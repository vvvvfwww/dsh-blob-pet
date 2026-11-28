/**
 * engine-manifest.cjs — 引擎文件清单与版本的唯一真源。
 *
 * 以前 ENGINE_ORDER 抄在 4 处（lib/index.js、tools/engine-core.cjs、
 * tools/smoke.cjs、web/gallery.html 的 8 个 <script>），版本抄在 3 处
 * （package.json、lib/index.js 的 VERSION、web/pet.js 的 PET_BUILD），
 * 增删一个引擎模块要改四处，网页徽标一度停在 0.8.9 而包版本已是 0.9.1。
 *
 * 现在只在这里定义一次；其它地方一律 require 本文件（ESM 侧用 createRequire）。
 * tools/check-consistency.cjs 会断言 gallery.html 的 <script src> 顺序与本清单一致。
 */
const fs = require('fs')
const path = require('path')

// 浏览器里按这个顺序 <script> 载入；宿主 bundleDoc 也按这个顺序拼接。
const ENGINE_ORDER = [
  'geometry-data.js',
  'math.js',
  'tables.js',
  'pose.js',
  'tricks.js',
  'fx.js',
  'eyes.js',
  'character.js',
]

function readPackageVersion(root) {
  const file = path.join(root || path.resolve(__dirname, '..'), 'package.json')
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!pkg.version || typeof pkg.version !== 'string') throw new Error('package.json 缺少 version')
  return pkg.version
}

module.exports = { ENGINE_ORDER, readPackageVersion }
