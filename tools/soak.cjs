#!/usr/bin/env node
/**
 * soak.cjs — 连跑 N 轮回归，用来看"稳定不稳定"而不是"过一次"。
 *
 * 一次全绿说明不了什么：端口泄漏、临时目录堆积、断言依赖真实时钟、偶发 ECONNRESET，
 * 都只在第 5~15 轮才露头。这个脚本每轮做四件事：
 *   1. 串行跑 check-consistency / smoke / host-test / contract-test / native-smoke
 *      （串行是必须的：host-test 钉 39217、contract-test 钉 39321，并行会互相抢端口）
 *   2. 轮后探一次端口是否释放、临时目录/未清子进程有没有堆积
 *   3. 抽一次分状态帧成本（BENCH_MS 调小，看 20 轮里有没有漂移）
 *   4. 每 N 轮补一次"真 Python 客户端打真 sidecar"的通路验证（short / stream 两种模式）
 *
 * 用法：
 *   node tools/soak.cjs                 # 默认 20 轮
 *   node tools/soak.cjs --rounds 5
 *   node tools/soak.cjs --no-bench --no-py
 *   node tools/soak.cjs --json out.json # 结果落盘（默认 .out/soak-<时间戳>.json）
 */
const { spawnSync, spawn } = require('child_process')
const fs = require('fs')
const net = require('net')
const os = require('os')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const argv = process.argv.slice(2)
const argOf = (name, dflt) => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : dflt
}
const ROUNDS = Number(argOf('rounds', 20))
const WITH_BENCH = !argv.includes('--no-bench')
const WITH_PY = !argv.includes('--no-py')
const PY_EVERY = Number(argOf('py-every', 5))
const OUT = argOf('json', path.join(ROOT, '.out', 'soak-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'))

const STEPS = [
  ['check-consistency', 'tools/check-consistency.cjs'],
  ['smoke', 'tools/smoke.cjs'],
  ['host-test', 'tools/host-test.cjs'],
  ['contract-test', 'tools/contract-test.cjs'],
  ['native-smoke', 'tools/native-smoke.cjs'],
]
const PORTS = [39217, 39321, 39341]

function runNode(script, env, timeoutMs) {
  const t0 = Date.now()
  const r = spawnSync(process.execPath, [script], {
    cwd: ROOT, encoding: 'utf8', timeout: timeoutMs || 180000,
    env: { ...process.env, ...(env || {}) },
  })
  const tail = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).slice(-6).join('\n')
  return { ok: r.status === 0, ms: Date.now() - t0, status: r.status, tail }
}
function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer()
    // EADDRINUSE = 被占（真泄漏）；其它错误（Windows 排除端口段 EACCES 等）是"探不了"，
    // 不能当空闲——否则会漏报，也不能当泄漏——否则会误报。单独记成 unknown。
    s.once('error', (e) => resolve(e.code === 'EADDRINUSE' ? false : 'unknown:' + e.code))
    s.once('listening', () => s.close(() => resolve(true)))
    s.listen(port, '127.0.0.1')
  })
}
function tempDebris() {
  const tmp = os.tmpdir()
  let names = []
  try { names = fs.readdirSync(tmp) } catch { return [] }
  return names.filter((n) => /^bp-(contract|native|live|soak|look)-/.test(n) || /^blob-pet-look-(test|scheck|fcheck)-/.test(n))
}
function dshTmpDebris() {
  const dir = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  try { return fs.readdirSync(dir).filter((n) => n.includes('.tmp-')) } catch { return [] }
}
function benchOnce() {
  const t0 = Date.now()
  const r = spawnSync(process.execPath, ['tools/bench-states.cjs'], {
    cwd: ROOT, encoding: 'utf8', timeout: 180000,
    env: { ...process.env, BENCH_MS: '400' },
  })
  const out = (r.stdout || '') + (r.stderr || '')
  const vals = {}
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(\w+)\s+([\d.]+) ms\/帧/)
    if (m) vals[m[1]] = Number(m[2])
  }
  return { ok: r.status === 0, ms: Date.now() - t0, vals }
}

// —— 真 Python 客户端打真 sidecar（有 python 才跑；没有就记 skip）——
function findPython() {
  // 顺序：环境变量 → DSH 自带的运行时（相对 home 找，不写死某人机器路径）→ PATH
  const cands = [process.env.BLOB_PET_PYTHON].filter(Boolean)
  try {
    const rt = path.join(os.homedir(), '.dsh', 'dsh-runtimes')
    for (const d of fs.readdirSync(rt)) {
      const exe = path.join(rt, d, 'dependencies', 'python', 'python.exe')
      if (fs.existsSync(exe)) { cands.push(exe); break }
    }
  } catch {}
  cands.push('python', 'python3', 'py')
  for (const c of cands) {
    try {
      if (c.includes('/') || c.includes('\\')) { if (fs.existsSync(c)) return c }
      else {
        const r = spawnSync(c, ['-c', 'import sys;print(sys.executable)'], { encoding: 'utf8', timeout: 5000 })
        const exe = (r.stdout || '').trim()
        if (r.status === 0 && exe) return exe
      }
    } catch {}
  }
  return null
}
async function pythonRound() {
  const py = findPython()
  if (!py) return { ok: true, skipped: 'no-python' }
  const host = spawn(process.execPath, [path.join(ROOT, 'tools', 'soak', 'host-live.cjs')], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
  let ready = false
  host.stdout.on('data', (d) => { if (String(d).includes('READY')) ready = true })
  const t0 = Date.now()
  while (!ready && Date.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 100))
  if (!ready) { host.kill(); return { ok: false, error: 'host not ready' } }
  const r = spawnSync(py, [path.join(ROOT, 'tools', 'soak', 'frames-client.py')], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  // 等它真的退出再进入探漏：kill() 只是发信号，立刻探端口会把 39341 误报成泄漏
  const exited = new Promise((res) => host.once('exit', res))
  host.kill()
  await Promise.race([exited, new Promise((res) => setTimeout(res, 3000))])
  await new Promise((res) => setTimeout(res, 400))
  const out = ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/)
  const line = out.find((l) => l.startsWith('PY_CLIENT_OK')) || ''
  return { ok: r.status === 0 && !!line, out: out.slice(-3), status: r.status }
}

;(async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true })

  // 机器上可能已有历史残留：只报"本轮之后的增量"，不然第一天就永远红
  const baseTemp = tempDebris().length
  const baseDsh = dshTmpDebris().length
  if (baseTemp || baseDsh) console.log('  （开始时已有残留：temp=' + baseTemp + ' dshTmp=' + baseDsh + '，只统计增量）')

  const rounds = []
  const cfgFile = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'blob-pet.json')
  const cfgHash = () => { try { return require('crypto').createHash('sha1').update(fs.readFileSync(cfgFile)).digest('hex').slice(0, 10) } catch { return 'absent' } }
  const cfgBefore = cfgHash()

  console.log('soak: ' + ROUNDS + ' 轮，bench=' + WITH_BENCH + '，python 每 ' + PY_EVERY + ' 轮一次')
  let failedRounds = 0
  for (let i = 1; i <= ROUNDS; i++) {
    const rec = { round: i, steps: [], leaks: {}, at: new Date().toISOString() }
    for (const [name, script] of STEPS) {
      const r = runNode(script)
      rec.steps.push({ name, ...r })
      if (!r.ok) { console.log('  ✗ ' + name + ' (' + r.ms + 'ms)\n' + r.tail); }
    }
    if (WITH_BENCH) { rec.bench = benchOnce(); if (!rec.bench.ok) console.log('  ✗ bench') }
    if (WITH_PY && i % PY_EVERY === 0) { rec.py = await pythonRound(); if (!rec.py.ok) console.log('  ✗ python client ' + JSON.stringify(rec.py)) }

    // 泄漏检查放在轮末（此时所有子进程应已退出）
    await new Promise((r) => setTimeout(r, 300))
    rec.leaks.ports = {}
    for (const p of PORTS) rec.leaks.ports[p] = await portFree(p)
    rec.leaks.temp = tempDebris().slice(baseTemp)          // 只看增量
    rec.leaks.tempCount = tempDebris().length
    rec.leaks.dshTmp = dshTmpDebris().slice(baseDsh)
    rec.leaks.cfgStable = cfgHash() === cfgBefore

    const bad = rec.steps.filter((s) => !s.ok)
    const leaky = Object.entries(rec.leaks.ports).filter(([, free]) => free === false).map(([p]) => p)
      .concat(Object.entries(rec.leaks.ports).filter(([, free]) => typeof free === 'string').map(([p, v]) => 'unknown:' + p + ':' + v))
      .concat(rec.leaks.temp.length ? ['temp:' + rec.leaks.temp.length] : [])
      .concat(rec.leaks.dshTmp.length ? ['dshTmp:' + rec.leaks.dshTmp.length] : [])
      .concat(rec.leaks.cfgStable ? [] : ['config-changed'])
    if (bad.length || leaky.length || (rec.py && !rec.py.ok)) failedRounds++
    rounds.push(rec)
    const benchTxt = rec.bench && rec.bench.vals.writing != null ? ' writing=' + rec.bench.vals.writing + 'ms' : ''
    console.log('round ' + String(i).padStart(2) + '/' + ROUNDS + '  ' + (bad.length || leaky.length ? 'FAIL' : 'ok') +
      '  ' + rec.steps.map((s) => s.name + ':' + (s.ok ? s.ms : 'FAIL')).join(' ') + benchTxt +
      (leaky.length ? '  LEAK ' + leaky.join(',') : ''))
    fs.writeFileSync(OUT, JSON.stringify({ rounds, failedRounds, cfgHash: cfgBefore }, null, 2))
  }

  const benchs = rounds.map((r) => r.bench && r.bench.vals.writing).filter((x) => typeof x === 'number')
  const summary = {
    rounds: ROUNDS,
    failedRounds,
    stepFailures: STEPS.map(([n]) => [n, rounds.filter((r) => r.steps.find((s) => s.name === n && !s.ok)).length]),
    benchWriting: benchs.length ? { min: Math.min(...benchs), max: Math.max(...benchs), avg: +(benchs.reduce((a, b) => a + b, 0) / benchs.length).toFixed(3) } : null,
    leakRounds: rounds.filter((r) => Object.values(r.leaks.ports).some((f) => f === false) || r.leaks.temp.length || r.leaks.dshTmp.length || !r.leaks.cfgStable).length,
    out: OUT,
  }
  console.log('\nSOAK ' + (failedRounds ? 'FAILED' : 'OK') + ' ' + JSON.stringify(summary))
  fs.writeFileSync(OUT, JSON.stringify({ rounds, failedRounds, summary }, null, 2))
  process.exit(failedRounds ? 1 : 0)
})()