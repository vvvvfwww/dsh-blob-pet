// soak 夹具：起一个真 sidecar（假 ctx），给真 Python 客户端打。
// 只被 tools/soak.cjs 调用，不参与运行时链路。
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')          // repo/
const OUT = path.resolve(__dirname, '..', '..', '.out', 'soak-home')
const PORT = 39341

fs.mkdirSync(OUT, { recursive: true })
process.env.DSH_HOME = OUT
process.env.BLOB_PET_TEST_PORT = String(PORT)
process.env.BLOB_PET_LOOK_FILE = path.join(OUT, 'blob-pet-look.json')
// petWindow:false —— 测试机没有 PySide6，别真去拉窗
fs.writeFileSync(path.join(OUT, 'blob-pet.json'), JSON.stringify({ petWindow: false }))

;(async () => {
  const mod = (await import('file:///' + path.join(ROOT, 'lib', 'index.js').replace(/\\/g, '/'))).default
  const ctx = {
    webServer: { port: 1, register: () => () => {}, tapIndex: () => () => {} },
    connection: { requestRejection: () => false },
    get: () => null,
    on: () => () => {},
    effect: (fn) => { ctx._cleanup = fn(); return () => {} },
  }
  mod.apply(ctx)
  await new Promise((r) => setTimeout(r, 500))
  const cfg = JSON.parse(fs.readFileSync(path.join(OUT, 'blob-pet.json'), 'utf8'))
  fs.writeFileSync(path.join(OUT, 'token.txt'), cfg.token)
  console.log('READY port=' + cfg.port)
  setTimeout(() => { try { ctx._cleanup() } catch {} ; process.exit(0) }, 60000)
})()
