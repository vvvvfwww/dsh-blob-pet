// dsh-blob-pet 宿主隔离测试：假 cordis ctx 起插件，验证 GUI 路由 + sidecar + SSE + token 栅栏
//
// 两条纪律（0.9.2 补的，之前吃过亏）：
//   1. 动过的东西一定还回去：真实 ~/.dsh/blob-pet.json 先备份，**无论成功失败都在 finally 里还原**。
//      以前只在 happy path 还原，任何一条断言失败都会把 {port:39217,...} 留在真实配置里，
//      下一轮再"备份"时备份到的就是这份毒值 —— 一次失败污染之后所有轮次。
//   2. 每个 log 都要么是断言，要么明确标注 informational。以前 GUI 路由 500 了也照样 exit 0，
//      soak 连跑 20 轮全绿但证明力为零。
const fs = require('fs')
const http = require('http')
const path = require('path')
const os = require('os')

const PORT = 39217
process.env.BLOB_PET_TEST_PORT = String(PORT)
// 与 lib/index.js 同一口径：DSH_HOME 优先，其次 os.homedir()/.dsh。
// 以前写死 USERPROFILE || HOME，在 DSH_HOME 指向别处的机器上 token 永远对不上（/cmd 全 403）。
const DSH_DIR = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')

let fails = 0
function ok(cond, msg, extra) {
  if (cond) console.log('ok  ', msg)
  else { fails++; console.error('FAIL', msg + (extra ? ' | ' + extra : '')) }
}
// 带超时：对端接受连接却不回包时，没有超时的 http.get 会永久挂起整轮
function get(url, headers, timeoutMs) {
  return new Promise((res) => {
    // agent:false —— 每次开新连接。Node 19+ 的全局 agent 默认 keepAlive，
    // 会复用"已经 close 掉的服务器"上残留的空闲连接，让 dispose 断言假绿/假红。
    const req = http.get(url, { headers: headers || {}, agent: false }, (r) => {
      const chunks = []
      r.on('data', (c) => chunks.push(c))
      r.on('end', () => res({ code: r.statusCode, body: Buffer.concat(chunks).toString('utf8'), headers: r.headers }))
    })
    req.setTimeout(timeoutMs || 5000, () => { try { req.destroy() } catch {} ; res({ code: -2, body: 'timeout' }) })
    req.on('error', (e) => res({ code: 0, body: String(e.message) }))
  })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const cfgPath = path.join(DSH_DIR, 'blob-pet.json')
  // 备份 live 宿主的 rendezvous，测完原样还回去（别把正在跑的 sidecar 的 port/token 擦了）
  const backup = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath) : null
  let lookTmp = null
  let ctx = null
  try {
    // 预设 cfg：钉测试端口；关掉自动开窗（别真拉起原生窗）；开 GUI 注入以测通道
    fs.writeFileSync(cfgPath, JSON.stringify({ port: PORT, petWindow: false, gui: true }))
    // 外观文件走临时路径，别把用户真实外观写坏
    lookTmp = path.join(os.tmpdir(), 'blob-pet-look-test-' + process.pid + '.json')
    process.env.BLOB_PET_LOOK_FILE = lookTmp
    try { fs.unlinkSync(lookTmp) } catch {}

    const mod = (await import('file:///' + path.resolve('lib/index.js').replace(/\\/g, '/'))).default
    // ——— 假 ctx ———
    const handlers = {}
    const registered = []
    ctx = {
      webServer: {
        port: 1,
        register: (r) => { registered.push(r); return () => {} },
        tapIndex: (fn) => { handlers.tapIndex = fn; return () => {} },
      },
      connection: { requestRejection: () => false },
      get: (k) => (k === 'connection' ? ctx.connection : null),
      on: (name, fn) => { (handlers[name] = handlers[name] || []).push(fn); return () => {} },
      effect: (fn) => { const d = fn(); ctx._cleanup = d && typeof d === 'function' ? d : null; return () => {} },
    }
    mod.apply(ctx)

    // 等 rendezvous 出现 32 位 token（以前是死等 400ms：端口被占时读到的是预设值，
    // 后续所有 HTTP 会打到一个不属于本测试的监听者）
    const deadline = Date.now() + 5000
    let cfg = {}
    while (Date.now() < deadline) {
      try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) } catch {}
      if (cfg.token && String(cfg.token).length === 32) break
      await sleep(50)
    }
    ok(String(cfg.token || '').length === 32, 'rendezvous 写了 32 位 token')
    ok(cfg.port === PORT, 'sidecar 钉在测试端口 ' + PORT, '实际 ' + cfg.port)
    ok(cfg.version === require('../package.json').version, 'rendezvous 版本与 package.json 一致')
    if (cfg.port !== PORT) throw new Error('端口被占，测试无法继续（避免打到别的进程）')

    // GUI 路由（假 requestRejection=false 直接放行）
    const fire = async (p, req) => {
      const r = registered.find((x) => x.kind === 'exact' ? x.path === p : p.startsWith(x.path))
      if (!r) return { code: -1, body: '' }
      const res = {
        writes: [], headers: null,
        writeHead(c, h) { this.code = c; this.headers = h || {}; return this },
        setHeader() {},
        end(x) { this.done = true; if (x) this.writes.push(String(x)) },
        write(x) { this.writes.push(String(x)) },
      }
      await r.handler(req || { url: p, headers: {}, on() {} }, res)
      return { code: res.code, body: res.writes.join('') }
    }
    const bundle = await fire('/blob-pet/pet.js')
    ok(bundle.code === 200, 'GUI pet.js 200', 'got ' + bundle.code)
    ok(bundle.body.length > 200000, 'GUI pet.js 体积 >200KB（' + bundle.body.length + '）')
    ok(/__BLOB_PET_BOOT__/.test(bundle.body), 'GUI bundle 含 boot 段')
    ok(bundle.body.startsWith('window.__BLOB_PET_BOOT__='), 'boot 段在 bundle 开头（pet.js 一 eval 就要读版本）')
    ok(bundle.body.includes('"version":"' + require('../package.json').version + '"'), 'boot 段注入的是 package.json 的版本')
    const gr = await fire('/blob-pet/grok/math.js')
    ok(gr.code === 200 && gr.body.length > 5000, 'GUI grok/math.js 200（' + gr.body.length + ' B）', 'got ' + gr.code)
    const gal = await fire('/blob-pet/gallery')
    ok(gal.code === 200 && gal.body.length > 5000, 'GUI gallery 200（' + gal.body.length + ' B）', 'got ' + gal.code)

    // 外观同步：GET 读；POST 写文件 + 套到宿主内引擎
    const lookGet = await fire('/blob-pet/look')
    ok(lookGet.code === 200 && JSON.parse(lookGet.body).ok === true, 'GUI look GET 200 且 ok')
    const postLook = async (obj) => {
      const r = registered.find((x) => x.kind === 'exact' && x.path === '/blob-pet/look')
      if (!r) return { code: -1, body: '' }
      const evs = {}
      const req = {
        url: '/blob-pet/look', method: 'POST', headers: {},
        on(ev, fn) { (evs[ev] = evs[ev] || []).push(fn); return req },
        destroy() {},
      }
      const res = { writes: [], writeHead(c) { this.code = c; return this }, setHeader() {}, end(x) { if (x) this.writes.push(String(x)) }, write(x) { this.writes.push(String(x)) } }
      const done = r.handler(req, res)
      await new Promise((r2) => setTimeout(r2, 0))
      ;(evs.data || []).forEach((f) => f(Buffer.from(JSON.stringify(obj))))
      ;(evs.end || []).forEach((f) => f())
      await done
      return { code: res.code, body: res.writes.join('') }
    }
    const lookPost = await postLook({ size: 132, shape: 'egg', grad: true, ink: { from: '#061021', to: '#4f7fc4', angle: 0 } })
    let lookFile = {}
    try { lookFile = JSON.parse(fs.readFileSync(lookTmp, 'utf8')) } catch {}
    ok(lookPost.code === 200, 'GUI look POST 200', 'got ' + lookPost.code)
    ok(lookFile.shape === 'egg' && lookFile.size === 132, 'look POST 落盘生效（shape=' + lookFile.shape + ' size=' + lookFile.size + '）')
    ok(lookFile.ink && lookFile.ink.from === '#061021', 'look POST 保留墨色（' + (lookFile.ink && lookFile.ink.from) + '）')
    const injectHtml = handlers.tapIndex('<html><body></body></html>')
    ok(injectHtml.includes('/blob-pet/pet.js'), 'tapIndex 注入 pet.js')

    // sidecar（团子本体已原生窗；pet.js/launcher 路由应移除，gallery/grok/events/state 保留）
    const base = 'http://127.0.0.1:' + PORT
    const sBun = await get(base + '/pet.js')
    ok(sBun.code === 404, 'sidecar 不暴露 pet.js（只留 gallery/grok/state）', 'got ' + sBun.code)
    const sGal = await get(base + '/gallery')
    ok(sGal.code === 200, 'SB gallery 200', 'got ' + sGal.code)
    const sGrok = await get(base + '/grok/character.js')
    ok(sGrok.code === 200 && sGrok.body.length > 10000, 'SB grok 200（' + sGrok.body.length + ' B）', 'got ' + sGrok.code)
    const st = JSON.parse((await get(base + '/state')).body)
    ok(st.ok === true && st.version === require('../package.json').version, 'SB /state 版本 ' + st.version)
    ok(st.inHost === true && st.frameClients === 0, 'SB /state inHost 且无帧订阅者')
    const bad = await get(base + '/events')
    ok(bad.code === 404, 'SB /events 无 token → 404', 'got ' + bad.code)

    // /cmd 通用交互通道：拖动 / 放下 / 眼光跟随 / 深浅色 / 摸头 / 表演
    const cmd = (q) => get(base + '/cmd?k=' + cfg.token + '&' + q)
    const badCmd = await get(base + '/cmd?c=pet')
    ok(badCmd.code === 403, 'SB /cmd 无 token → 403', 'got ' + badCmd.code)
    // dragging 是稳定态，严格断言；drag-end 的 bouncing 只有 900ms 寿命，
    // 失败时把耗时打出来，用来区分「真回归」和「机器太慢导致采样晚于 900ms」
    for (const [q, want] of [['c=dragging', 'dragging'], ['c=drag-end', 'bouncing'], ['c=pet', 'happy'], ['c=show', 'playful']]) {
      const t0 = Date.now()
      const r = await cmd(q)
      const s = JSON.parse((await get(base + '/state')).body)
      const elapsed = Date.now() - t0
      ok(r.code === 200 && s.engineState === want, 'SB /cmd ' + q + ' → ' + want, 'got ' + s.engineState + ' @' + elapsed + 'ms')
    }
    const rPtr = await cmd('c=pointer&nx=0.5&ny=-0.4')
    const rSch = await cmd('c=scheme&v=dark')
    ok(rPtr.code === 200 && rSch.code === 200, 'SB /cmd pointer/scheme 200')
    ok(JSON.parse((await get(base + '/state')).body).engineState !== null, '引擎仍活着')

    // sidecar /events 已移除（0.6.1）：团子窗走 /frames，独立窗 SSE 随之删除
    const sEvents = await get(base + '/events?k=' + cfg.token)
    ok(sEvents.code === 404, 'sidecar /events 已移除（带 token 也 404）', 'got ' + sEvents.code)

    // 退出清理：跑 dispose，端口必须真的释放（以前这条只是 log，从来不会让测试失败）
    ctx._cleanup()
    await sleep(300)
    const after = await get(base + '/state')
    ok(after.code === 0 || after.code === -2 || /refused|timeout/i.test(String(after.body)),
      'dispose 后 sidecar 已关闭（连接被拒）', 'got ' + after.code + ' ' + String(after.body).slice(0, 60))
  } finally {
    // —— 无论成功失败：还原真实配置 + 清临时外观文件 ——
    try { if (backup) fs.writeFileSync(cfgPath, backup) } catch (e) { console.error('WARN 还原配置失败:', e.message) }
    try { if (lookTmp) fs.unlinkSync(lookTmp) } catch {}
    try { if (ctx && typeof ctx._cleanup === 'function') ctx._cleanup() } catch {}
  }
  if (fails) { console.error('\nHOST_TEST_FAILED (' + fails + ')'); process.exit(1) }
  console.log('DONE')
  process.exit(0)
})().catch((e) => { console.error('CRASH', e && e.stack ? e.stack : e); process.exit(1) })
