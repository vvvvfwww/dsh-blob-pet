/**
 * check-consistency.cjs — 静态一致性断言（不需要 DSH、不需要 PySide6，纯读文件）。
 *
 * 修的是「同一件事抄了好几份，改一处忘了另一处」这类问题：
 *   版本号、引擎文件清单、工具映射、图鉴的 <script> 列表、测试入口、fps 协商参数。
 * 任何一条漂移都直接非零退出，适合放进 npm test / CI 第一道门。
 */
const fs = require('fs')
const path = require('path')
const { ENGINE_ORDER, readPackageVersion } = require('./engine-manifest.cjs')

const ROOT = path.resolve(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
let fails = 0
function ok(cond, msg) {
  if (cond) console.log('ok  ', msg)
  else { fails++; console.error('FAIL', msg) }
}

// 1) 版本只有 package.json 一个真源
const VERSION = readPackageVersion(ROOT)
ok(/^\d+\.\d+\.\d+/.test(VERSION), 'package.json version = ' + VERSION)
const libSrc = read('lib/index.js')
ok(!/const\s+VERSION\s*=\s*'/.test(libSrc), 'lib/index.js 不再硬编码 VERSION')
ok(/readPackageVersion\(ROOT\)/.test(libSrc), 'lib/index.js 从 engine-manifest 取版本')
const petSrc = read('web/pet.js')
ok(!/PET_BUILD\s*=\s*'\d/.test(petSrc), 'web/pet.js 不再硬编码 PET_BUILD')
ok(/__BLOB_PET_BOOT__\.version/.test(petSrc), 'web/pet.js 从 boot 段取版本')

// 2) 引擎清单只有 tools/engine-manifest.cjs 一个真源
const files = [
  ['lib/index.js', /\.\.\/tools\/engine-manifest\.cjs/],
  ['tools/engine-core.cjs', /require\('\.\/engine-manifest\.cjs'\)/],
  ['tools/smoke.cjs', /engine-manifest\.cjs/],
  ['tools/native-smoke.cjs', /NATIVE_SMOKE_DONE/],
]
for (const [rel, re] of files) ok(re.test(read(rel)), rel + ' 引用 engine-manifest')
for (const rel of ['lib/index.js', 'tools/engine-core.cjs', 'tools/smoke.cjs']) {
  const src = read(rel)
  ok(!/ENGINE_ORDER\s*=\s*\[\s*'geometry-data\.js'/.test(src), rel + ' 没有第二份 ENGINE_ORDER 字面量')
}

// 3) 图鉴的 <script src="grok/*.js"> 顺序必须与清单一致
const gal = read('web/gallery.html')
const tags = [...gal.matchAll(/<script src="grok\/([\w.-]+\.js)"><\/script>/g)].map((m) => m[1])
ok(JSON.stringify(tags) === JSON.stringify(ENGINE_ORDER), 'gallery.html 的引擎脚本顺序 = ENGINE_ORDER（' + tags.length + ' 个）')
if (JSON.stringify(tags) !== JSON.stringify(ENGINE_ORDER)) {
  console.error('  清单:', ENGINE_ORDER.join(', '))
  console.error('  图鉴:', tags.join(', '))
}

// 4) 每个引擎文件真实存在
for (const f of ENGINE_ORDER) ok(fs.existsSync(path.join(ROOT, 'web/grok', f)), 'web/grok/' + f + ' 存在')

// 5) 测试入口
const pkg = JSON.parse(read('package.json'))
for (const s of ['test', 'bench', 'build:offline']) ok(!!(pkg.scripts && pkg.scripts[s]), 'package.json 有 scripts.' + s)
if (pkg.scripts && pkg.scripts.test) {
  for (const must of ['check-consistency', 'smoke.cjs', 'host-test.cjs']) ok(pkg.scripts.test.includes(must), 'scripts.test 含 ' + must)
}

// 6) 帧率协商双端一致（宿主默认 25，原生窗请求 25）
ok(/const DEFAULT_FPS = 25/.test(libSrc), 'lib/index.js DEFAULT_FPS = 25')
const py = read('tools/pet-native.py')
ok(/FRAME_FPS\s*=\s*25/.test(py), 'pet-native.py FRAME_FPS = 25')
ok(/\/frames\?k=\{self\.token\}&fps=/.test(py), 'pet-native.py 请求 /frames 时带 fps=')

// 7) 配置写入必须走原子写（不许再出现裸 writeFileSync 写 blob-pet*.json）
ok(!/writeFileSync\(CONFIG_FILE/.test(libSrc), 'lib/index.js 不用裸 writeFileSync 写 CONFIG_FILE')
ok(!/writeFileSync\(LOOK_FILE/.test(libSrc), 'lib/index.js 不用裸 writeFileSync 写 LOOK_FILE')

console.log(fails ? '\nCONSISTENCY FAILED (' + fails + ')' : '\nCONSISTENCY OK')
process.exit(fails ? 1 : 0)
