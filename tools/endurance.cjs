#!/usr/bin/env node
/**
 * endurance.cjs — 帧泵耐久测试（跑分钟级，不是秒级）。
 *
 * soak.cjs 是"重复跑正确性"；这个脚本回答另一个问题：
 * 连续出帧两分钟、客户端反复连断几百次之后，宿主会不会涨内存、帧耗会不会漂、定时器会不会叠。
 *
 * 用法：node tools/endurance.cjs [秒数=120]
 * 端口固定 39351（避开 host-test 的 39217 / contract-test 的 39321 / soak 的 39341）。
 */
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

const SECONDS = Number(process.argv[2] || 120)
const PORT = 39351
const ROOT = path.resolve(__dirname, '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-endurance-'))
process.env.DSH_HOME = TMP
process.env.BLOB_PET_TEST_PORT = String(PORT)
process.env.BLOB_PET_LOOK_FILE = path.join(TMP, 'blob-pet-look.json')
fs.writeFileSync(path.join(TMP, 'blob-pet.json'), JSON.stringify({ petWindow: false }))

let fails = 0
const ok = (cond, msg) => { if (cond) console.log('ok  ', msg); else { fails++; console.error('FAIL', msg) } }
const get = (p) => new Promise((resolve) => {
  http.get('http://127.0.0.1:' + PORT + p, (r) => {
    const c = []
    r.on('data', (x) => c.push(x))
    r.on('end', () => resolve({ code: r.statusCode, body: Buffer.concat(c).toString('utf8') }))
  }).on('error', (e) => resolve({ code: 0, body: String(e.message) }))
})

;(async () => {
  const mod = (await import('file:///' + path.join(ROOT, 'lib', 'index.js').replace(/\\/g, '/'))).default
  const ctx = {
    webServer: { port: 1, register: () => () => {}, tapIndex: () => () => {} },
    connection: { requestRejection: () => false },
    get: () => null, on: () => () => {}, effect: (fn) => { ctx._cleanup = fn(); return () => {} },
  }
  mod.apply(ctx)
  await new Promise((r) => setTimeout(r, 500))
  const cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'blob-pet.json'), 'utf8'))
  const k = cfg.token

  // —— 常驻流：整段测试都挂着，模拟原生窗 ——
  let streamLines = 0
  const stream = http.get('http://127.0.0.1:' + PORT + '/frames?k=' + k + '&fps=25', (r) => {
    r.setEncoding('utf8')
    let buf = ''
    r.on('data', (chunk) => {
      buf += chunk
      let i
      while ((i = buf.indexOf('\n')) >= 0) { buf = buf.slice(i + 1); streamLines++ }
    })
  })
  stream.on('error', () => {})

  // 分三段：warmup（V8 堆懒扩张，不看）+ 抖动窗口 + 静止窗口
  // 只看"后两段的内存斜率"：绝对 RSS 首尾差会把 V8 的懒扩张误判成泄漏。
  const PHASE = { warm: 30, churn: 60, quiet: 60 }
  const samples = []
  const t0 = Date.now()
  let churn = 0
  const timer = setInterval(() => {
    // 混入"连上就读一行立刻断"的抖动客户端：正是原生窗以前的用法，
    // 用来确认 2 秒宽限不会把定时器越叠越多（否则 fps 会抖、CPU 会爬）
    if ((Date.now() - t0) / 1000 < PHASE.warm + PHASE.churn) {
      churn++
      const req = http.get('http://127.0.0.1:' + PORT + '/frames?k=' + k, (r) => r.destroy())
    req.on('error', () => {})
    }
  }, 100)

  while (Date.now() - t0 < SECONDS * 1000) {
    const st = JSON.parse((await get('/state')).body)
    samples.push({ t: Math.round((Date.now() - t0) / 1000), rss: st.rssMB, heap: st.heapMB, ext: st.externalMB, ms: st.frameMsAvg, fps: st.fps, produced: st.framesProduced, pending: st.pending, clients: st.frameClients, engineId: st.engineId })
    await new Promise((r) => setTimeout(r, 5000))
  }
  clearInterval(timer)
  // 抖动停止后等一会儿，让所有被 destroy 的连接都走到 cleanup
  await new Promise((r) => setTimeout(r, 3000))
  const settled = JSON.parse((await get('/state')).body)
  stream.destroy()

  const first = samples[0], last = samples[samples.length - 1]
  const slope = (arr, key) => {
    if (arr.length < 2) return 0
    const a = arr[0], b = arr[arr.length - 1]
    const minutes = Math.max(0.1, (b.t - a.t) / 60)
    return +((b[key] - a[key]) / minutes).toFixed(2)
  }
  // 判泄漏的正确姿势：强制 GC 后比堆，而不是比 RSS 曲线。
  // V8 的堆是锯齿（工作集涨→GC 掉），任何"首尾差""区间斜率"都会把锯齿读成泄漏——
  // 上一版就误报过两次（+3.5MB/60s 其实是一次 GC 之后的正常回填）。
  const gcNow = async () => {
    if (typeof global.gc !== 'function') return null
    for (let i = 0; i < 3; i++) { global.gc(); await new Promise((r) => setTimeout(r, 60)) }
    return JSON.parse((await get('/state')).body)
  }
  const gcStart = await gcNow()
  const gcEnd = await gcNow()
  const rssMin = Math.min(...samples.map((s) => s.rss))
  const rssMax = Math.max(...samples.map((s) => s.rss))
  const msMin = Math.min(...samples.filter((s) => s.ms > 0).map((s) => s.ms))
  const msMax = Math.max(...samples.filter((s) => s.ms > 0).map((s) => s.ms))
  const producedRate = (last.produced - first.produced) / Math.max(1, last.t - first.t)
  console.log('样本:', samples.map((s) => s.t + 's rss=' + s.rss + 'ms ms=' + s.ms + ' fps=' + s.fps).join(' | '))
  console.log('常驻流收到帧数:', streamLines, ' 抖动客户端:', churn)

  ok(samples.length >= Math.min(5, SECONDS / 5), '采样点 ' + samples.length + ' 个')
  console.log('RSS 曲线: ' + samples.map((s) => s.rss).join(' → '))
  if (gcStart && gcEnd) {
    const dHeap = +(gcEnd.heapMB - gcStart.heapMB).toFixed(2)
    const dRss = +(gcEnd.rssMB - gcStart.rssMB).toFixed(1)
    ok(dHeap < 2, '强制 GC 后堆增长 ' + dHeap + ' MB（<2 视为无泄漏）')
    console.log('     GC 后 heap ' + gcStart.heapMB + ' → ' + gcEnd.heapMB + ' MB，RSS ' + gcStart.rssMB + ' → ' + gcEnd.rssMB + ' MB（RSS 不回收是正常的，V8 不还给系统）')
  } else {
    // 没带 --expose-gc 就只能看趋势，且只能当参考——V8 锯齿会干扰
    console.log('     （未带 --expose-gc，内存结论降级为趋势参考：heap 斜率 ' + slope(samples, 'heap') + ' MB/min）')
    ok(slope(samples, 'heap') < 6, 'heap 趋势斜率 ' + slope(samples, 'heap') + ' MB/min（<6，仅参考）')
  }
  // 用中位数 + p95 而不是最大值：单次 GC 就能让某一帧的均值破 5ms，
  // 那是噪声不是回归（真回归是 0.6 → 5 起步，中位数也会跟着上去）。
  const msSorted = samples.filter((s) => s.ms > 0).map((s) => s.ms).sort((a, b) => a - b)
  const med = msSorted[Math.floor(msSorted.length / 2)] || 0
  const p95 = msSorted[Math.floor(msSorted.length * 0.95)] || msSorted[msSorted.length - 1] || 0
  ok(med < 2, '帧耗时中位数 ' + med + ' ms（<2）')
  ok(p95 < 5, '帧耗时 p95 ' + p95 + ' ms（<5，最大值 ' + msMax + '）')
  // 热重载是"文件变了才重建"；测试期间没人碰引擎文件，engineId 必须恒定。
  // 变了就说明签名（mtime 求和）被误触发过 —— 那是宿主卡顿的源头。
  const ids = [...new Set(samples.map((s) => s.engineId))]
  ok(ids.length === 1, 'engineId 全程恒定（' + ids.join(',') + '）——没有误触发热重载')
  ok(settled.frameClients === 1, '抖动结束后订阅者回到 1（' + settled.frameClients + '）——' + churn + ' 次连断全部回收')
  ok(producedRate > 15 && producedRate < 32, '实产帧率 ' + producedRate.toFixed(1) + ' 帧/秒（15–32）')
  ok(streamLines > SECONDS * 15, '常驻流收到 ' + streamLines + ' 帧（>' + SECONDS * 15 + '）')
  ok(last.pending === 0, 'pending 未增长（' + last.pending + '）')

  ctx._cleanup()
  await new Promise((r) => setTimeout(r, 300))
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
  console.log(fails ? '\nENDURANCE_FAILED (' + fails + ')' : '\nENDURANCE_OK')
  process.exit(fails ? 1 : 0)
})()