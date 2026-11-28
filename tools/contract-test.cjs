/**
 * contract-test.cjs — 0.9.2 优化项的契约测试（纯 node，不需要 DSH、不需要 PySide6）。
 *
 * 覆盖这些「改了但容易悄悄坏掉」的行为：
 *   1. 静态资源：gzip/brotli 压缩、ETag + 304、白名单（不接受 ../）
 *   2. 帧率协商：/frames?fps=N 的实产节拍、/state 的 fps 与可观测指标、断流后停摆
 *   3. 配置：原子写（无 .tmp 残留）、坏文件自动备份并回默认
 *   4. pending 配对表有上限（不会无限涨）
 *
 * 用法：node tools/contract-test.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')

const PORT = 39321
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-contract-'))
process.env.DSH_HOME = TMP                       // 隔离：不碰真实 ~/.dsh
process.env.BLOB_PET_TEST_PORT = String(PORT)
process.env.BLOB_PET_LOOK_FILE = path.join(TMP, 'blob-pet-look.json')

let fails = 0
function ok(cond, msg) {
  if (cond) console.log('ok  ', msg)
  else { fails++; console.error('FAIL', msg) }
}
function get(p, headers) {
  return new Promise((resolve) => {
    // agent:false：避免复用 keep-alive 连接（见 host-test 里的同一处说明）
    http.get('http://127.0.0.1:' + PORT + p, { headers: headers || {}, agent: false }, (r) => {
      const chunks = []
      r.on('data', (c) => chunks.push(c))
      r.on('end', () => resolve({ code: r.statusCode, body: Buffer.concat(chunks).toString('utf8'), headers: r.headers }))
    }).on('error', (e) => resolve({ code: 0, body: String(e.message), headers: {} }))
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 连一条 /frames 流，countMs 内数收到多少帧，然后断开
function streamFrames(query, countMs) {
  return new Promise((resolve) => {
    let n = 0
    const req = http.get('http://127.0.0.1:' + PORT + '/frames' + query, (r) => {
      let buf = ''
      r.on('data', (c) => {
        buf += c
        let i
        while ((i = buf.indexOf('\n')) >= 0) { buf = buf.slice(i + 1); n++ }
      })
    })
    setTimeout(() => { try { req.destroy() } catch {} ; resolve(n) }, countMs)
  })
}

;(async () => {
  fs.writeFileSync(path.join(TMP, 'blob-pet.json'), JSON.stringify({ petWindow: false }))
  const mod = (await import('file:///' + path.resolve(__dirname, '../lib/index.js').replace(/\\/g, '/'))).default
  const handlers = {}
  const registered = []
  const ctx = {
    webServer: { port: 1, register: (r) => { registered.push(r); return () => {} }, tapIndex: (fn) => { handlers.tapIndex = fn; return () => {} } },
    connection: { requestRejection: () => false },
    get: (k) => (k === 'connection' ? ctx.connection : null),
    on: (name, fn) => { (handlers[name] = handlers[name] || []).push(fn); return () => {} },
    effect: (fn) => { const d = fn(); ctx._cleanup = d && typeof d === 'function' ? d : null; return () => {} },
  }
  mod.apply(ctx)
  await sleep(400)

  // 假 GUI 请求：带 headers 才测得到压缩与 304
  const fire = async (p, headers) => {
    const r = registered.find((x) => (x.kind === 'exact' ? x.path === p : String(p).startsWith(x.path)))
    if (!r) return { code: -1, body: '' }
    const res = {
      writes: [], headers: null,
      // 真 res.writeHead 返回 res（可链式 .end()），假 res 也要照做，否则 403 分支会抛
      writeHead(c, h) { this.code = c; this.headers = {}; for (const k of Object.keys(h || {})) this.headers[k.toLowerCase()] = h[k]; return this },
      setHeader() {},
      end(x) { if (x) this.writes.push(Buffer.isBuffer(x) ? x.toString('utf8') : String(x)) },
      write(x) { this.writes.push(Buffer.isBuffer(x) ? x.toString('utf8') : String(x)) },
    }
    await r.handler({ url: p, headers: headers || {}, on() {} }, res)
    return { code: res.code, body: res.writes.join(''), headers: res.headers || {} }
  }

  // ——— 1. 静态资源 ———
  const plain = await fire('/blob-pet/pet.js')
  const gz = await fire('/blob-pet/pet.js', { 'accept-encoding': 'gzip' })
  const br = await fire('/blob-pet/pet.js', { 'accept-encoding': 'br' })
  ok(plain.code === 200 && plain.body.length > 200000, 'pet.js 明文可读（' + plain.body.length + ' B）')
  ok(gz.headers['content-encoding'] === 'gzip', 'pet.js 命中 Accept-Encoding: gzip')
  ok(br.headers['content-encoding'] === 'br', 'pet.js 命中 Accept-Encoding: br')
  const rawLen = plain.body.length
  console.log('     bundle 明文', rawLen, 'B → gzip', gz.body.length, 'B（' + Math.round((1 - gz.body.length / rawLen) * 100) + '% off）→ br', br.body.length, 'B')
  const etag = plain.headers.etag
  ok(!!etag, 'pet.js 有 ETag')
  const notMod = await fire('/blob-pet/pet.js', { 'if-none-match': etag })
  ok(notMod.code === 304, 'pet.js 带 If-None-Match 回 304')
  const grok1 = await fire('/blob-pet/grok/math.js')
  const grok2 = await fire('/blob-pet/grok/math.js', { 'if-none-match': grok1.headers.etag })
  ok(grok1.code === 200 && grok2.code === 304, 'grok/*.js ETag → 304')
  const bad = await fire('/blob-pet/grok/..%2f..%2fpackage.json')
  ok(bad.code === 403, 'grok 路由拒绝路径穿越')

  // ——— 2. 帧率协商与可观测 ———
  const cfg = JSON.parse(fs.readFileSync(path.join(TMP, 'blob-pet.json'), 'utf8'))
  const k = cfg.token
  ok(typeof k === 'string' && k.length === 32, 'rendezvous 写了 token')
  const st0 = JSON.parse((await get('/state')).body)
  ok(st0.fps === 0, '无订阅者时 fps = 0（引擎停摆）')
  for (const f of ['framesProduced', 'frameMsAvg', 'rssMB', 'pending', 'engineState']) ok(f in st0, '/state 有 ' + f)
  // 等订阅者真的被回收（close 事件是异步的）。这一步同时是一条断言：
  // 以前两条流之间没有任何等待，fps=10 会撞上还没清掉的 25fps 订阅者。
  const waitClients = async (want, ms) => {
    const end = Date.now() + (ms || 2000)
    let s = null
    while (Date.now() < end) {
      s = JSON.parse((await get('/state')).body)
      if (s.frameClients === want) return s
      await sleep(50)
    }
    return s
  }

  // 先跑满 2 秒：frameMsAvg 是最近 64 帧滑窗，1 秒只有 ~20 个样本，
  // 一次 GC 在 20 样本窗口里会被放大 3 倍（64 样本里只有 1/3 影响）。
  // 填满再读是收紧证据，不是放宽阈值——20ms 仍然等于「稳态不超过预算的一半」。
  const before = JSON.parse((await get('/state')).body)
  const n25 = await streamFrames('?k=' + k, 2000)
  const st1 = JSON.parse((await get('/state')).body)
  ok(st1.fps === 25, '默认订阅 → /state fps = 25')
  ok(n25 >= 35 && n25 <= 60, '2 秒收到约 50 帧（实收 ' + n25 + '）')
  // 服务端实产帧数：比客户端到达计数噪声小一个数量级，能同时抓「掉到 62.5fps」和「真冻结」
  const producedDelta = st1.framesProduced - before.framesProduced
  ok(producedDelta >= 40 && producedDelta <= 62, '2 秒实产 ' + producedDelta + ' 帧（40–62，对应 20–31 fps）')
  ok(st1.frameMsAvg > 0 && st1.frameMsAvg < 20, '帧耗时均值合理（' + st1.frameMsAvg + ' ms，滑窗已满）')

  const after25 = await waitClients(0, 3000)
  ok(after25 && after25.frameClients === 0, '断流后订阅者被回收（frameClients = 0）', 'got ' + (after25 && after25.frameClients))
  const n10 = await streamFrames('?k=' + k + '&fps=10', 2000)
  const st10 = JSON.parse((await get('/state')).body)
  ok(st10.fps === 10, 'fps=10 协商生效（/state fps = 10）')
  ok(n10 >= 12 && n10 <= 28, 'fps=10 时 2 秒收到 12–28 帧（实收 ' + n10 + '）')
  // 停摆要看「真的不再产帧」，不能看 fps —— fps 是订阅者的愿望值，
  // 断流后 2 秒宽限期内 setInterval 还在跑，而 fps 早就读 0 了。
  await sleep(2200)
  const st2 = JSON.parse((await get('/state')).body)
  ok(st2.fps === 0, '断流后 fps 归 0')
  const p1 = st2.framesProduced
  await sleep(600)
  const st2b = JSON.parse((await get('/state')).body)
  ok(st2b.framesProduced === p1, '宽限期(2s)过后真的停摆（600ms 内产帧数不再增长，' + p1 + ' → ' + st2b.framesProduced + '）')

  // ——— 3. 配置：坏文件备份 + 原子写无残留 ———
  fs.writeFileSync(process.env.BLOB_PET_LOOK_FILE, '{ this is not json')
  const look = JSON.parse((await fire('/blob-pet/look')).body)
  ok(look.ok === true && Object.keys(look.look).length === 0, '坏 look 文件读成空对象（不崩）')
  const baks = fs.readdirSync(TMP).filter((f) => f.startsWith('blob-pet-look.json.bak-'))
  ok(baks.length >= 1, '坏 look 文件留了 .bak 备份（' + baks.length + '）')
  const post = await fire('/blob-pet/look', { 'content-type': 'application/json' })
  // 走真实 POST：需要 data/end 事件
  const postRes = await new Promise((resolve) => {
    const evs = {}
    const req = { url: '/blob-pet/look', method: 'POST', headers: {}, on(ev, fn) { (evs[ev] = evs[ev] || []).push(fn); return req }, destroy() {} }
    const res = { writes: [], writeHead(c) { this.code = c }, setHeader() {}, end(x) { if (x) this.writes.push(String(x)) } }
    const done = registered.find((x) => x.kind === 'exact' && x.path === '/blob-pet/look').handler(req, res)
    setTimeout(() => { (evs.data || []).forEach((f) => f(Buffer.from(JSON.stringify({ size: 120, shape: 'bean' }))));(evs.end || []).forEach((f) => f()) }, 0)
    done.then(() => resolve({ code: res.code, body: res.writes.join('') }))
  })
  ok(postRes.code === 200, 'look POST 成功')
  ok(JSON.parse(postRes.body).look.shape === 'bean', 'look 写入生效')
  ok(fs.readdirSync(TMP).every((f) => !f.includes('.tmp-')), '原子写没留 .tmp 残渣')

  // ——— 4. pending 有上限 ———
  const emit = (sessionId, type, data) => {
    for (const fn of (handlers['session/event'] || [])) fn({ id: sessionId }, { type, data })
  }
  emit('s1', 'user/message', { source: { kind: 'user' } })
  emit('s1', 'turn/start', { turn: 1 })
  for (let i = 0; i < 1200; i++) emit('s1', 'tool/call', { callId: 'c' + i, name: 'read' })
  const st3 = JSON.parse((await get('/state')).body)
  ok(st3.pending <= 500, 'pending 有上限（1200 次无结果 call → ' + st3.pending + '）')
  emit('s1', 'turn/end', { reason: 'done' })

  ctx._cleanup()
  await sleep(200)
  if (fails) {
    // 失败时保留临时目录，方便看 .bak / .tmp 现场；成功才删
    console.error('（失败，临时目录保留：' + TMP + '）')
    console.error('\nCONTRACT_FAILED (' + fails + ')')
    process.exit(1)
  }
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
  console.log('\nCONTRACT_OK')
  process.exit(0)
})().catch((e) => { console.error('CRASH', e && e.stack ? e.stack : e); process.exit(1) })
