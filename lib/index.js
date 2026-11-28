/**
 * dsh-blob-pet — 宿主侧。
 *
 * 三件事：
 *   1. 引擎：形象引擎跑在宿主进程内（tools/engine-core.cjs，node:vm
 *      全局隔离（非安全边界），单实例），sidecar HTTP（仅 127.0.0.1，token 栅栏）对外供 /frames 帧流、
 *      /pet 摸头表演、/cmd 拖拽交互、/gallery 图鉴、/state 状态。
 *   2. 原生窗：插件启动时拉起 PySide6 原生窗（tools/pet-native.py），经 /frames
 *      取帧渲染，是纯显示端。DSH 开 = 团子窗自动开；DSH 退出 = dispose 里收窗。
 *   3. GUI 注入：默认关（避免双份团子）；~/.dsh/blob-pet.json 写 {"gui": true} 可开。
 *      自动开团子窗可用 {"petWindow": false} 关。
 *
 * 0.9.2 优化（行为不变，逐项都有回归口径）：
 *   - 版本与引擎清单单一真源：tools/engine-manifest.cjs（以前版本抄 3 处、清单抄 4 处）
 *   - 帧生产节拍跟订阅者对齐：/frames?fps=N，默认 25fps（以前固定 16ms≈62.5fps，58% 白算）
 *   - 启动/退出去同步阻塞：pythonw 探测与 taskkill 改异步（以前 2 处 execSync 卡主线程）
 *   - 配置原子写（tmp+rename，坏文件留 .bak）与校验
 *   - 事件桥健壮性：pending TTL/上限、SSE 背压、按会话节流、primarySessionId 跟随活跃会话
 *   - 静态资源合并路由 + ETag/304 + gzip/brotli（注入 bundle 265KB → 84KB gzip）
 *   - /state 增可观测指标：fps / 实产帧数 / 帧耗时均值 / RSS
 */
import fs from 'node:fs'
import os from 'node:os'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { ENGINE_ORDER, readPackageVersion } = require('../tools/engine-manifest.cjs')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const WEB_DIR = path.join(ROOT, 'web')
const GROK_DIR = path.join(WEB_DIR, 'grok')
const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const CONFIG_FILE = path.join(DSH_HOME, 'blob-pet.json')
const WINDOW_FILE = process.env.BLOB_PET_WINDOW_FILE || path.join(DSH_HOME, 'blob-pet-window.json')
// 外观（身形/墨色渐变/眼睛微调）：GUI 面板改完写这里，原生窗的渲染桥轮询同一份文件
const LOOK_FILE = process.env.BLOB_PET_LOOK_FILE || path.join(DSH_HOME, 'blob-pet-look.json')
// 版本只在 package.json 写一次（以前 lib/index.js 还有一份硬编码，网页徽标停在 0.8.9）
const VERSION = readPackageVersion(ROOT)
const DEFAULT_FPS = 25      // 原生窗就是按 25fps 消费的；再高只是白算
const MAX_FPS = 30          // 上限：弹簧观感够，CPU 不炸

// 工具名 → 气泡词。GUI/引擎各自带一张映射表，这里的 label 只给日志与老客户端兜底
const TOOL_LABELS = {
  bash: '跑命令', ops_bash: '跑命令', read: '读文件', write: '写文件', edit: '改代码',
  glob: '找文件', grep: '搜代码', ops_grep: '搜代码', ops_glob: '找文件', ops_read_files: '读文件',
  web_search: '上网查', web_fetch: '读网页', todo_write: '排计划',
  subagent: '派分身', subagent_fork: '派分身', workflow: '编排分身',
  ask_user_question: '等你回话', present: '交付文件',
  agent_teams_create: '组队', agent_teams_add_member: '招队员', agent_teams_approve: '团队开工',
  agent_teams_status: '看团队', agent_teams_send_message: '团队喊话',
  create_goal: '立目标', update_goal: '对目标', get_goal: '查目标',
  schedule_create: '定闹钟', schedule_edit: '调闹钟', plugin_manager: '装插件',
  compress: '整理记忆', decompress: '翻旧账', skill: '翻技能书',
  ops_discover_tools: '找工具', load_workspace_dependencies: '载依赖',
}

// ————— 文件小工具：原子写 + 容错读 —————
// 以前 writeLook / writeRendezvous 直接 writeFileSync：断电或进程被杀会留半截 JSON，
// 下次读 parse 失败又静默回默认 —— 用户看到的就是「团子没了 / token 对不上 / 外观回默认」。
function atomicWriteJSON(file, obj, opts = {}) {
  const text = JSON.stringify(obj, null, 2)
  const tmp = file + '.tmp-' + process.pid
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(tmp, text, opts.mode ? { mode: opts.mode } : undefined)
    // 同卷 rename 是原子的：要么旧文件、要么新文件，不会读到半截
    fs.renameSync(tmp, file)
    return true
  } catch {
    try { fs.rmSync(tmp, { force: true }) } catch {}
    return false
  }
}
function readJSONObject(file) {
  let raw
  try { raw = fs.readFileSync(file, 'utf8') } catch { return {} }
  try {
    const j = JSON.parse(raw)
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object')
    return j
  } catch {
    // 坏文件不静默丢：留一份 .bak-<时间戳> 给用户/我们自己查，再回默认值
    try { fs.copyFileSync(file, file + '.bak-' + Date.now()) } catch {}
    try { console.warn('[blob-pet] 配置文件损坏，已备份并回默认：', file) } catch {}
    return {}
  }
}

export default {
  name: 'dsh-blob-pet',
  inject: ['webServer', 'connection'],
  apply(ctx) {
    const disposers = []
    const clients = new Set()    // GUI 页的 SSE

    // ————— 配置（~/.dsh/blob-pet.json；字段缺失走默认） —————
    const readCfg = () => readJSONObject(CONFIG_FILE)
    function readLook() {
      return readJSONObject(LOOK_FILE)
    }
    function writeLook(patch) {
      const next = { ...readLook(), ...(patch || {}), updatedAt: Date.now() }
      atomicWriteJSON(LOOK_FILE, next)
      return next
    }
    function writeRendezvous(port, token) {
      const prev = readCfg()
      const next = { ...prev, version: VERSION, port, token, guiPort: (ctx.webServer && ctx.webServer.port) || null, updatedAt: Date.now() }
      atomicWriteJSON(CONFIG_FILE, next, { mode: 0o600 })
      return next
    }

    // ————— 1. GUI 注入（默认关：桌宠活在独立窗，避免页面里再冒出一个） —————
    // 例外：机器上没有 pythonw/PySide6 时自动退回网页团子（见 spawnPetWindow），
    // 否则「装完什么都没发生」——这是别人第一次装插件最容易踩的坑。
    // 用户显式写 {"gui": false} 时不注入，尊重原意。
    let guiFallback = false
    const guiOn = () => {
      const g = readCfg().gui
      if (g === false) return false
      return g === true || guiFallback
    }
    disposers.push(
      ctx.webServer.tapIndex((html) => {
        if (!guiOn() || html.indexOf('/blob-pet/pet.js') !== -1) return html
        const tag = '<script defer src="/blob-pet/pet.js?v=' + VERSION + '"></script>'
        if (html.indexOf('</body>') !== -1) return html.replace('</body>', tag + '</body>')
        return html + tag
      }),
    )
    try {
      if (ctx && typeof ctx.on === 'function') {
        ctx.on('webserver/index-inject', (table) => {
          try {
            if (!Array.isArray(table) || !guiOn()) return
            for (const row of table) {
              if (!row) continue
              if (row.kind === 'script-src' && row.src === '/blob-pet/pet.js') return
              if (row.kind === 'script' && typeof row.text === 'string' && row.text.includes('/blob-pet/pet.js')) return
            }
            table.push({
              kind: 'script', placement: 'body',
              text: '(function(){try{var d=document.body||document.head||document.documentElement;if(!d)return;' +
                'var s=document.createElement("script");s.src="/blob-pet/pet.js?v=' + VERSION + '";' +
                's.onerror=function(){};d.appendChild(s)}catch(e){}})()',
            })
          } catch {}
        })
      }
    } catch {}

    // ————— DSH 路由信任栅栏 —————
    function rejected(req, res) {
      try {
        const conn = ctx.get('connection') || ctx.connection
        if (!conn || typeof conn.requestRejection !== 'function') return false
        const code = conn.requestRejection(req)
        if (code === undefined || code === null || code === false) return false
        res.statusCode = typeof code === 'number' ? code : 403
        res.end()
        return true
      } catch { return false }
    }
    function route(kind, pathname, handler) {
      disposers.push(
        ctx.webServer.register({
          kind, path: pathname,
          handler: async (req, res) => {
            if (rejected(req, res)) return
            try { await handler(req, res) } catch (err) {
              try { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('blob-pet: ' + err.message) } catch {}
            }
          },
        }),
      )
    }

    // ————— 静态资源：一份实现，两个前缀共用 —————
    // 以前 /gallery、/grok/* 在 webServer 侧和 sidecar 侧各写了一遍；体积 265KB 还 no-store。
    // 现在统一走这里：ETag（mtime+size）+ 304，Accept-Encoding 命中就压（gzip 84KB / br 70KB）。
    const assetCache = new Map()   // file -> { mtime, size, raw, gzip, br }
    function assetOf(file) {
      let st
      try { st = fs.statSync(file) } catch { return null }
      const hit = assetCache.get(file)
      if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit
      const raw = fs.readFileSync(file)
      const rec = { mtime: st.mtimeMs, size: st.size, raw, gzip: zlib.gzipSync(raw, { level: 9 }), br: zlib.brotliCompressSync(raw) }
      if (assetCache.size > 32) assetCache.clear()
      assetCache.set(file, rec)
      return rec
    }
    function pickEncoding(req, rec) {
      const ae = String((req.headers && req.headers['accept-encoding']) || '')
      if (rec.br && /(^|,)\s*br\s*(;|,|$)/i.test(ae)) return { body: rec.br, enc: 'br' }
      if (rec.gzip && /(^|,)\s*gzip\s*(;|,|$)/i.test(ae)) return { body: rec.gzip, enc: 'gzip' }
      return { body: rec.raw, enc: '' }
    }
    function serveAsset(req, res, file, type, etagSeed) {
      const rec = assetOf(file)
      if (!rec) { res.writeHead(404).end(); return }
      const hdr = (req && req.headers) || {}   // 假 req（测试桩）可能没有 headers
      const etag = '"' + (etagSeed || rec.size + '-' + Math.round(rec.mtime)) + '"'
      if ((hdr['if-none-match'] || '') === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); res.end(); return }
      const picked = pickEncoding(req, rec)
      const head = {
        'Content-Type': type,
        'Cache-Control': 'no-cache',
        ETag: etag,
        Vary: 'Accept-Encoding',
        'Content-Length': String(picked.body.length),
      }
      if (picked.enc) head['Content-Encoding'] = picked.enc
      res.writeHead(200, head)
      res.end(picked.body)
    }
    function sendText(req, res, text, type, etagSeed) {
      try {
        const raw = Buffer.from(text, 'utf8')
        const hdr = (req && req.headers) || {}
        const etag = '"' + (etagSeed || raw.length) + '"'
        if ((hdr['if-none-match'] || '') === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); res.end(); return }
        const ae = String(hdr['accept-encoding'] || '')
        let body = raw
        const head = { 'Content-Type': type, 'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding' }
        if (/\bbr\b/.test(ae)) { body = zlib.brotliCompressSync(raw); head['Content-Encoding'] = 'br' }
        else if (/\bgzip\b/.test(ae)) { body = zlib.gzipSync(raw, { level: 9 }); head['Content-Encoding'] = 'gzip' }
        head['Content-Length'] = String(body.length)
        res.writeHead(200, head)
        res.end(body)
      } catch { try { res.writeHead(500).end() } catch {} }
    }
    // 文件名白名单：/grok/ 下只认 .js 且不许跳出目录
    function grokAssetFile(urlPath, prefix) {
      const rel = decodeURIComponent(String(urlPath || '').split('?')[0].replace(prefix, ''))
      if (!/^[\w.-]+\.js$/.test(rel)) return { code: 403 }
      const file = path.join(GROK_DIR, rel)
      if (!file.startsWith(GROK_DIR)) return { code: 403 }
      return { file }
    }
    const JS_TYPE = 'application/javascript; charset=utf-8'
    const HTML_TYPE = 'text/html; charset=utf-8'

    // ————— 引擎 bundle（共享给 GUI 与 sidecar） —————
    let bundleSig = ''
    let bundleText = ''
    function bundleDoc(base) {
      const parts = ENGINE_ORDER.map((f) => path.join(GROK_DIR, f)).concat(path.join(WEB_DIR, 'pet.js'))
      const sig = parts.map((p) => { try { return fs.statSync(p).mtimeMs } catch { return 0 } }).join(',') + '|' + VERSION
      if (sig !== bundleSig) {
        bundleText = parts.map((p) => fs.readFileSync(p, 'utf8')).join('\n;\n')
        bundleSig = sig
      }
      // boot 必须在前面：pet.js 一 eval 就会读 __BLOB_PET_BOOT__（版本号 + base），
      // 以前拼在末尾，结果 pet.js 里的版本号只能写死（徽标停在 0.8.9）。
      const boot = 'window.__BLOB_PET_BOOT__=' + JSON.stringify({ version: VERSION, base }) + ';\n'
      return boot + bundleText
    }

    route('exact', '/blob-pet/pet.js', (req, res) => {
      sendText(req, res, bundleDoc('/blob-pet'), JS_TYPE, 'pet.js-' + VERSION + '-' + bundleSig.length)
    })
    route('prefix', '/blob-pet/grok', (req, res) => {
      const g = grokAssetFile(req.url, /^\/blob-pet\/grok\/?/)
      if (g.code) { res.writeHead(g.code).end(); return }
      serveAsset(req, res, g.file, JS_TYPE)
    })
    route('exact', '/blob-pet/gallery', (req, res) => {
      serveAsset(req, res, path.join(WEB_DIR, 'gallery.html'), HTML_TYPE)
    })

    // ————— 2. 事件桥（GUI + 原生窗共享；同时喂宿主内引擎） —————
    let seq = 0
    function broadcast(p) {
      try { getEngine().ev(p) } catch {}  // 引擎在宿主内：事件直达
      if (!clients.size) return
      const frame = 'id: ' + (++seq) + '\ndata: ' + JSON.stringify(p) + '\n\n'
      for (const res of clients) {
        // 背压：卡住的标签页不写就会在宿主内存里堆 SSE 帧，堆到阈值直接断它（浏览器会自己重连）
        if (res.writableLength > 1 << 20) { try { res.destroy() } catch {} ; clients.delete(res); continue }
        try { res.write(frame) } catch { clients.delete(res) }
      }
    }
    function sseOpen(req, res, set) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
      })
      res.write('data: ' + JSON.stringify({ t: 'hello', status: running ? 'running' : 'idle' }) + '\n\n')
      set.add(res)
      const ping = setInterval(() => { try { res.write(': ping\n\n') } catch { clearInterval(ping); set.delete(res) } }, 15000)
      const cleanup = () => { clearInterval(ping); set.delete(res) }
      req.on('close', cleanup); req.on('error', cleanup); res.on('error', cleanup)
    }

    let primarySessionId = null
    let lastSessionId = null
    let running = false
    // pending：tool/call → tool/result 的配对。以前没有 TTL 也没有上限，
    // 缺 callId 的 tool/result（或流被打断）就永久残留，长会话里能涨到几万条。
    const pending = new Map()
    const PENDING_TTL = 5 * 60 * 1000
    const PENDING_MAX = 500
    function notePending(callId, name) {
      if (!callId) return
      const now = Date.now()
      if (pending.size >= PENDING_MAX) {
        for (const [k, v] of pending) if (now - v.at > PENDING_TTL) pending.delete(k)
        while (pending.size >= PENDING_MAX) {
          const k = pending.keys().next().value
          if (k === undefined) break
          pending.delete(k)
        }
      }
      pending.set(callId, { name, at: now })
    }

    // 正文增量节流：以前是全局单值，多个会话/多个 GUI 会互相把对方的节流窗口吃掉
    const deltaAt = new Map()
    disposers.push(
      ctx.on('agent/assistant-stream', (payload) => {
        try {
          const p = payload || {}
          const agent = p.agent, frame = p.frame
          if (!agent || !frame || !agent.session) return
          const sid = agent.session.id || 'default'
          if (primarySessionId && sid !== primarySessionId) return
          if (frame.type === 'start') { broadcast({ t: 'attempt-start' }); return }
          if (frame.type !== 'chunk' || !frame.chunk) return
          const now = Date.now()
          if (now - (deltaAt.get(sid) || 0) < 400) return
          const c = frame.chunk
          if (c.type === 'reasoning-delta' && c.text) { deltaAt.set(sid, now); broadcast({ t: 'delta', kind: 'reasoning' }) }
          else if (c.type === 'text-delta' && c.text) { deltaAt.set(sid, now); broadcast({ t: 'delta', kind: 'text' }) }
          if (deltaAt.size > 64) deltaAt.clear()
        } catch {}
      }),
    )

    disposers.push(
      ctx.on('session/event', (session, event) => {
        try {
          const sessionId = (session && session.id) || 'default'
          lastSessionId = sessionId
          const type = event && event.type
          const d = (event && event.data) || {}

          if (type === 'user/message' && d.source && d.source.kind === 'user') {
            primarySessionId = sessionId
            broadcast({ t: 'user' })
            return
          }
          // 跟随活跃会话：后台/定时任务、子会话开始自己的回合时接棒（空闲时才接，免得抢当前回合）
          if (type === 'turn/start' && !running && sessionId !== primarySessionId) primarySessionId = sessionId
          if (sessionId !== primarySessionId && primarySessionId) return

          if (type === 'turn/start') { running = true; broadcast({ t: 'turn-start', turn: d.turn }); return }
          if (type === 'tool/call') {
            const cid = String(d.callId == null ? '' : d.callId)
            notePending(cid, d.name)
            broadcast({ t: 'tool', name: d.name, label: TOOL_LABELS[d.name] || d.name })
            return
          }
          if (type === 'tool/result') {
            const cid = d.message && d.message.content && d.message.content[0] && d.message.content[0].toolCallId
            const key = String(cid == null ? '' : cid)
            const rec = pending.get(key)
            pending.delete(key)
            broadcast({ t: 'tool-end', name: (rec && rec.name) || '', error: !!d.error })
            return
          }
          if (type === 'turn/end') { running = false; broadcast({ t: 'turn-end', reason: d.reason }); return }
          if (type === 'assistant/attempt') { broadcast({ t: 'attempt-failed' }); return }
          if (type === 'approval/asked') { broadcast({ t: 'approval', state: 'asked' }); return }
          if (type === 'approval/decided') { broadcast({ t: 'approval', state: 'decided' }); return }
        } catch {}
      }),
    )
    disposers.push(
      ctx.on('session/disposed', (session) => {
        const id = session && session.id
        if (!id) return
        if (primarySessionId === id) { primarySessionId = null; running = false }
        if (lastSessionId === id) lastSessionId = null
        deltaAt.delete(id)
      }),
    )

    route('exact', '/blob-pet/events', (req, res) => sseOpen(req, res, clients))
    // 外观同步：GET 读当前外观；POST 合并写文件并立刻套到宿主内引擎（原生窗由渲染桥轮询文件）
    route('exact', '/blob-pet/look', async (req, res) => {
      const send = (code, obj) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(obj))
      }
      if ((req.method || 'GET').toUpperCase() === 'GET') return send(200, { ok: true, look: readLook() })
      if ((req.method || '').toUpperCase() !== 'POST') return send(405, { ok: false })
      const body = await new Promise((resolve, reject) => {
        let buf = ''
        req.on('data', (c) => { buf += c; if (buf.length > 8192) { reject(new Error('too large')); try { req.destroy() } catch {} } })
        req.on('end', () => resolve(buf))
        req.on('error', reject)
      })
      let patch
      try { patch = JSON.parse(body || '{}') } catch { return send(400, { ok: false, error: 'bad json' }) }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return send(400, { ok: false, error: 'bad body' })
      const look = writeLook(patch)
      try { getEngine().cmd({ cmd: 'look', value: look }) } catch {}
      send(200, { ok: true, look })
    })
    route('exact', '/blob-pet/state', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(stateReport()))
    })

    // ————— 3. 原生桌宠窗 sidecar（仅 127.0.0.1；/events 要 ?k=token） —————
    // 引擎在宿主进程内跑（tools/engine-core.cjs，vm 全局隔离（非安全边界）），团子窗不再需要 node 子进程：
    //   /frames  NDJSON 帧流（按订阅者 fps 生产，默认 25fps，团子窗直读渲染）
    //   /events  SSE 事件流（备用/图鉴用）
    const TOKEN = randomBytes(16).toString('hex')
    let engine = null
    let engineId = randomBytes(4).toString('hex')
    let engineMtime = 0
    const frameClients = new Map() // res -> 该订阅者希望的 fps
    function getEngine() {
      // 按 engine-core.cjs 的 mtime 热重载：宿主进程常驻，require 缓存旧模块曾导致
      // 修好的引擎逻辑不生效（历史事故：改了 armIdle 但宿主还是旧引擎 → 点击无反应）。
      try {
        const f = path.join(ROOT, 'tools', 'engine-core.cjs')
        // 签名 = engine-core + web/grok 全部引擎文件：只改 grok/*.js 也要热重载
        const mt = [f].concat(ENGINE_ORDER.map((g) => path.join(GROK_DIR, g)))
          .map((x) => { try { return fs.statSync(x).mtimeMs } catch { return 0 } })
          .reduce((a, b) => a + b, 0)
        if (engine && mt !== engineMtime) {
          // 热重载前先停旧实例：定时器与 rAF 队列不 dispose 会跟着常驻宿主（内存与回调双重泄漏）
          try { engine.dispose() } catch {}
          engine = null
          engineId = randomBytes(4).toString('hex')
          frameWarmup = 5
          frameMsRing.length = 0
        }
        if (!engine) {
          // require 有模块缓存：不删缓存的话「改了 engine-core.cjs」只是白白 dispose 重建，
          // 跑的还是旧代码（web/grok/*.js 走 vm.runInContext 从磁盘读，所以那边改是真生效的）。
          // 注释以前把能力说大了，这里补上真正的一步。
          try { delete require.cache[require.resolve(f)] } catch {}
          const { createEngine } = require(f)
          engine = createEngine(ROOT)
          engineMtime = mt
          try { engine.cmd({ cmd: 'look', value: readLook() }) } catch {}
        }
      } catch (err) {
        if (!engine) {
          const { createEngine } = require(path.join(ROOT, 'tools', 'engine-core.cjs'))
          engine = createEngine(ROOT)
        }
      }
      return engine
    }

    // ————— 帧泵：节拍 = 订阅者要的最高 fps（默认 25，上限 30） —————
    // 以前固定 16ms（62.5fps），而原生窗只按 25fps 消费 —— 58% 的帧算完就丢。
    let engineTimer = null
    let timerInterval = 0
    let lastFrame = null
    let framesProduced = 0
    // 帧耗时用最近 64 帧的滑动均值：EMA 会被「首帧含引擎初始化」那一下拖住好几十帧，
    // 看着像退化，其实早就是稳态了（运维指标要能直接对着看）。
    const frameMsRing = []
    let frameWarmup = 5   // 引擎（重）建后的头几帧含角色构建，别污染均值
    function desiredFps() {
      let f = 0
      for (const v of frameClients.values()) if (v > f) f = v
      if (!f) return 0
      return Math.min(MAX_FPS, Math.max(1, Math.round(f)))
    }
    // 断流宽限：短连接客户端每条连接只活几毫秒，若"连接一断就停泵"，tick 几乎永远撞不上
    // 一次「有连接」的瞬间 —— 实测 3 秒收到 54 帧，去重后只有 1 张图（画面是冻的）。
    // 所以断开后再多跑 GRACE_MS：期间只推进引擎、缓存最新帧，下条连接就能拿到新鲜画面。
    const GRACE_MS = 2000
    let graceTimer = null
    function stopPump() {
      if (engineTimer) { clearInterval(engineTimer); engineTimer = null; timerInterval = 0 }
      // 以前只把 graceTimer 置 null 不清 timeout：现在只有宽限回调自己会调到这里所以还没炸，
      // 但任何新增调用点都会留下一个 2s 定时器 + 闭包。清掉是零成本的正确性。
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }
    }
    function retune() {
      const fps = desiredFps()
      if (!fps) {
        if (engineTimer) {
          if (!graceTimer) {
            graceTimer = setTimeout(() => {
              graceTimer = null
              if (!frameClients.size) stopPump()
            }, GRACE_MS)
          }
        }
        return
      }
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }
      const interval = Math.max(8, Math.round(1000 / fps))
      if (engineTimer && timerInterval === interval) return
      if (engineTimer) clearInterval(engineTimer)
      timerInterval = interval
      engineTimer = setInterval(tick, interval)
    }
    // 热重载探测（9 次 statSync）不能每帧做：Windows 上 stat 不便宜，25fps 下就是每秒 225 次。
    // 500ms 查一次足够——改引擎文件的人等半秒完全能接受。
    let lastProbeAt = 0
    function probeEngine() {
      const now = Date.now()
      if (now - lastProbeAt < 500) return
      lastProbeAt = now
      getEngine()
    }
    function tick() {
      // 有订阅者就干活；没订阅者但还在宽限期，就只推进引擎 + 缓存帧（不发）
      if (!frameClients.size && !graceTimer) return
      // 每次 tick 只推进一次引擎，所有订阅者共享同一帧（旧实现每个连接都推进，
      // 多客户端会互相偷跑状态机 —— 点了没反应的真凶之一）
      probeEngine()
      if (!engine) return
      const t0 = process.hrtime.bigint()
      try { lastFrame = engine.frame() } catch { return }
      const ms = Number(process.hrtime.bigint() - t0) / 1e6
      if (frameWarmup > 0) frameWarmup--
      else { frameMsRing.push(ms); if (frameMsRing.length > 64) frameMsRing.shift() }
      framesProduced++
      // 帧对象整体透传（svg/label/state/labelMs）：labelMs = 气泡剩余毫秒，原生窗用来做淡出
      if (!frameClients.size) return   // 宽限期：有帧无订阅者
      const line = JSON.stringify(lastFrame) + '\n'
      for (const res of frameClients.keys()) {
        if (res.writableLength > 1 << 20) { frameClients.delete(res); try { res.destroy() } catch {} ; continue }
        try { res.write(line) } catch { frameClients.delete(res) }
      }
    }
    function stateReport() {
      return {
        ok: true, version: VERSION, running,
        frameClients: frameClients.size,
        fps: desiredFps() || 0,
        framesProduced,
        frameMsAvg: frameMsRing.length ? +(frameMsRing.reduce((a, b) => a + b, 0) / frameMsRing.length).toFixed(3) : 0,
        pending: pending.size,
        guiClients: clients.size,
        inHost: true,
        engineId: engineId,
        engineState: engine ? engine.state : null,
        native: nativeState,
        rssMB: +(process.memoryUsage().rss / 1048576).toFixed(1),
        heapMB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1),
        externalMB: +(process.memoryUsage().external / 1048576).toFixed(1),
        uptimeSec: Math.round(process.uptime()),
        pid: process.pid,
      }
    }

    const testPort = Number(process.env.BLOB_PET_TEST_PORT || 0)
    const pinPort = Number(readCfg().port || 0)
    const wantPort = testPort || pinPort  // 0 = 临时端口（launcher 读文件即可）

    const sidecar = http.createServer((req, res) => {
      try {
        const u = new URL(req.url || '/', 'http://127.0.0.1')
        const p = u.pathname
        if (p === '/gallery') return serveAsset(req, res, path.join(WEB_DIR, 'gallery.html'), HTML_TYPE)
        // 浏览器 --app 独立小窗已移除（0.6.1）：团子只走内嵌 PySide 原生窗
        if (p.startsWith('/grok/')) {
          const g = grokAssetFile(p, /^\/grok\/?/)
          if (g.code) { res.writeHead(g.code).end(); return }
          return serveAsset(req, res, g.file, JS_TYPE)
        }
        // 单帧拉取（最可靠：一次请求一帧，无流式状态）
        if (p === '/frame') {
          if (u.searchParams.get('k') !== TOKEN) { res.writeHead(403).end(); return }
          let body
          try {
            body = JSON.stringify(getEngine().frame())
          } catch (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end(String(err)); return
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          return res.end(body)
        }
        if (p === '/frames') {
          if (u.searchParams.get('k') !== TOKEN) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('bad token') }
          // fps 协商：老客户端不带就是 25fps（与以前原生窗的消费节拍一致）
          const wantFps = Math.min(MAX_FPS, Math.max(1, Number(u.searchParams.get('fps')) || DEFAULT_FPS))
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' })
          // 立刻给一帧「缓存帧」，不推进引擎（否则每个新连接都偷跑一次状态机）
          // 帧整体序列化，labelMs 随之透传，不需要逐个字段挑
          if (lastFrame) { try { res.write(JSON.stringify(lastFrame) + '\n') } catch {} }
          frameClients.set(res, wantFps)
          retune()
          const cleanup = () => { frameClients.delete(res); retune() }
          req.on('close', cleanup); req.on('error', cleanup); res.on('error', cleanup)
          return
        }
        // sidecar /events（独立窗 SSE 订阅）已随浏览器窗移除；团子窗与图鉴走 /frames
        if (p === '/pet') {  // 摸头/表演（团子窗转发）
          if (u.searchParams.get('k') !== TOKEN) { res.writeHead(403).end(); return }
          getEngine().cmd({ cmd: u.searchParams.get('cmd') === 'show' ? 'show' : 'pet' })
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end('{"ok":true}')
        }
        // 通用交互指令：pet / show / dragging / drag-end / pointer / scheme
        if (p === '/cmd') {
          if (u.searchParams.get('k') !== TOKEN) { res.writeHead(403).end(); return }
          const c = { cmd: u.searchParams.get('c') || '' }
          const nx = u.searchParams.get('nx'), ny = u.searchParams.get('ny')
          if (nx !== null && ny !== null) { c.nx = Number(nx); c.ny = Number(ny) }
          const val = u.searchParams.get('v')
          if (val !== null) c.value = val
          try { getEngine().cmd(c) } catch (err) { res.writeHead(500).end(String(err)); return }
          res.writeHead(200, { 'Content-Type': 'application/json' })
          return res.end('{"ok":true}')
        }
        if (p === '/state') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          return res.end(JSON.stringify(stateReport()))
        }
        res.writeHead(404).end()
      } catch (err) {
        try { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('blob-pet sidecar: ' + err.message) } catch {}
      }
    })
    // 每次重试都要先把上一次挂的两个 once 摘掉：失败的尝试不会触发 listening，
    // 那个 once('listening') 会一直留着；端口被占时最后成功的那次会一次触发 N 个回调，
    // 于是 N 次 writeRendezvous + N 次开窗（WINDOW_FILE 被反复覆盖、窗开一个杀一个）。
    function listenAt(port, tries) {
      sidecar.removeAllListeners('error')
      sidecar.removeAllListeners('listening')
      sidecar.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && tries > 0) listenAt(port + 1, tries - 1)
        else if (err.code === 'EADDRINUSE') {
          // 钉住的端口区间全被占：退到临时端口（写进 rendezvous，窗照样连得上），别静默无 sidecar
          console.warn('[blob-pet] 端口区间被占用，回退临时端口')
          listenAt(0, 0)
        } else console.warn('[blob-pet] sidecar 启动失败：', err.message)
      })
      sidecar.once('listening', () => {
        const rp = sidecar.address() && sidecar.address().port
        writeRendezvous(rp, TOKEN)
        if (readCfg().petWindow !== false) spawnPetWindow(rp)
        else { nativeState.mode = 'disabled'; nativeState.reason = 'petWindow:false' }
      })
      sidecar.listen(port, '127.0.0.1')
    }
    listenAt(testPort || pinPort, (testPort || pinPort) ? 8 : 0)

    // ————— 3.5 原生桌宠窗：PySide6 透明小窗（非浏览器）；退出时只收自己开的那个 —————
    // 以前 where pythonw / tasklist / taskkill 全是 execSync：listen 回调与 dispose 里同步卡 50-300ms
    // （慢盘、杀软更明显），DSH 主线程跟着卡。
    let pyCache = null
    function capture(exe, args) {
      return new Promise((resolve) => {
        let out = ''
        let child
        try {
          child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
        } catch { resolve(''); return }
        child.stdout.on('data', (d) => { out += d })
        child.on('error', () => resolve(''))
        child.on('close', () => resolve(out))
      })
    }
    async function findPythonw() {
      if (pyCache) { try { if (fs.existsSync(pyCache)) return pyCache } catch {} ; pyCache = null }
      const la = process.env.LOCALAPPDATA || ''
      const cands = [
        process.env.BLOB_PET_PYTHON,
        path.join(la, 'Programs', 'Python', 'Python313', 'pythonw.exe'),
        path.join(la, 'Programs', 'Python', 'Python312', 'pythonw.exe'),
      ].filter(Boolean)
      for (const c of cands) { try { if (fs.existsSync(c)) { pyCache = c; return c } } catch {} }
      // PATH 兜底（异步：不占主线程）
      const out = await capture('where', ['pythonw'])
      const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0]
      if (first) { try { if (fs.existsSync(first)) { pyCache = first; return first } } catch {} }
      return null
    }
    // 原生窗自检：装完要么有一只团子，要么有一条能看懂的原因（以前找不到 pythonw 只 console.warn，
    // 用户侧看到的就是「什么都没发生」）。结果进 /state.native，面板/日志都能查。
    const nativeState = { ok: null, mode: 'pending', python: null, reason: null, pid: null, at: null, fallback: 'none' }
    let spawnSeq = 0
    async function spawnPetWindow(port) {
      const mine = ++spawnSeq
      await closeOurWindow() // 上一世残留窗先收掉（DSH 重启场景），保持单窗
      const py = await findPythonw()
      if (mine !== spawnSeq) return   // 期间又来了新的一次启动，放弃这次
      nativeState.python = py
      if (!py) {
        nativeState.ok = false
        nativeState.mode = 'unavailable'
        nativeState.reason = 'pythonw-not-found'   // 可用 BLOB_PET_PYTHON 指到具体 exe
        // 退回网页团子：装完至少看得到东西，而不是只在控制台留一行 warn
        guiFallback = true
        nativeState.fallback = 'web'
        console.warn('[blob-pet] 没找到 pythonw(PySide6)，原生窗不可用 → 已退回网页团子（BLOB_PET_PYTHON 可指定解释器）')
        return
      }
      const script = path.join(ROOT, 'tools', 'pet-native.py')
      let child
      try {
        child = spawn(py, [script, '--parent-pid', String(process.pid)], {
          detached: true, stdio: 'ignore', cwd: ROOT,
          windowsHide: true,
          env: { ...process.env, BLOB_PET_INHOST: '1' }, // 告诉窗：引擎在宿主内，连 /frames
        })
      } catch (err) {
        nativeState.ok = false
        nativeState.mode = 'error'
        nativeState.reason = 'spawn-failed: ' + err.message
        console.warn('[blob-pet] 原生窗启动失败：', err.message)
        return
      }
      child.unref()
      nativeState.ok = true
      nativeState.mode = 'spawned'
      nativeState.reason = null
      nativeState.pid = child.pid
      nativeState.at = Date.now()
      atomicWriteJSON(WINDOW_FILE, { pid: child.pid, at: Date.now() })
    }
    async function closeOurWindow() {
      let w
      try { w = JSON.parse(fs.readFileSync(WINDOW_FILE, 'utf8')) } catch { return }
      if (!w || !w.pid) return
      try { fs.rmSync(WINDOW_FILE, { force: true }) } catch {}
      if (process.platform !== 'win32') {
        try { process.kill(w.pid) } catch {}
        return
      }
      // 先确认这个 PID 还确实是 python（防 PID 复用误杀），再异步 taskkill
      const list = await capture('tasklist', ['/FI', 'PID eq ' + w.pid, '/FO', 'CSV', '/NH'])
      if (!/python/i.test(list)) return
      try {
        // detached + unref：即使宿主立刻退出，taskkill 也会被系统接着执行完
        const k = spawn('taskkill', ['/pid', String(w.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, detached: true })
        k.unref()
      } catch {}
    }

    ctx.effect(() => () => {
      closeOurWindow()
      try { if (engineTimer) clearInterval(engineTimer) } catch {}
      engineTimer = null
      try { if (graceTimer) clearTimeout(graceTimer) } catch {}
      graceTimer = null
      // 引擎自己起的定时器/rAF 也要停：engine-core 的 dispose() 可重复调用，失败不抛
      try { if (engine) engine.dispose() } catch {}
      engine = null
      lastFrame = null
      for (const d of disposers) { try { d() } catch {} }
      for (const res of clients) { try { res.end() } catch {} }
      clients.clear()
      for (const res of frameClients.keys()) { try { res.end() } catch {} }
      frameClients.clear()
      // close() 只停止接受新连接：已有的 keep-alive 连接会一直服务到空闲超时。
      // 卸载时把还挂着的连接也断掉，否则宿主已"卸载插件"却仍在应答（测试里能直接看到 200）。
      try { sidecar.closeAllConnections && sidecar.closeAllConnections() } catch {}
      try { sidecar.close() } catch {}
      // 端口/token 随进程失效：只擦这两项，保留用户手写配置（gui:false 等）
      try {
        const prev = readCfg()
        delete prev.port; delete prev.token; delete prev.guiPort; delete prev.updatedAt
        atomicWriteJSON(CONFIG_FILE, prev, { mode: 0o600 })
      } catch {}
    })

    try { console.log('[blob-pet] 已挂载：/blob-pet/* + sidecar(127.0.0.1) v' + VERSION) } catch {}
  },
}
