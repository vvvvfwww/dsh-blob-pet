#!/usr/bin/env node
/**
 * bench-states.cjs — 多状态单帧耗时基准（回归用）。
 *
 * 为什么要有它：engine.frame() 的成本跟"当前是什么状态"强相关（overlay 种类、
 * 眼睛形状、粒子数都不同），只测 idle 会把 pencil / 粒子这类热点摊平。
 * 之前 writing 比 idle 慢 14 倍就是只测 idle 才被漏掉的。
 *
 * 用法：
 *   node tools/bench-states.cjs                     # 默认跑仓库自身（root = 上一级）
 *   BENCH_ROOT=D:/path/to/other node tools/bench-states.cjs
 *   BENCH_MS=3000 BENCH_WARM_MS=800 node tools/bench-states.cjs
 *
 * 每个状态都**新建一个引擎**（互不污染），先热身让 overlay 弹簧收敛到稳态，
 * 再在固定时长里死循环调用 frame() 计时——同步循环里 setTimeout 不会插进来，
 * 所以测到的就是纯 frame() 成本。
 */
const path = require('path')

const ROOT = process.env.BENCH_ROOT ? path.resolve(process.env.BENCH_ROOT) : path.resolve(__dirname, '..')
const { createEngine } = require(path.join(ROOT, 'tools', 'engine-core.cjs'))

const MEASURE_MS = Number(process.env.BENCH_MS || 2000)
// 热身：writing 的 pencil overlay 要等 overlay 弹簧爬到 1（Jc>=1）才走 bodyD 那条分支，
// 不热身会测到过渡态。1s 足够所有状态的弹簧收敛。
const WARM_MS = Number(process.env.BENCH_WARM_MS || 1000)

// 场景：事件都走宿主真正会发的那几条（与 lib/index.js 的事件映射一致）
const SCENARIOS = [
  { name: 'idle', ev: null },
  { name: 'thinking', ev: { t: 'delta', kind: 'reasoning' } },
  { name: 'searching', ev: { t: 'tool', name: 'grep' } },
  { name: 'writing', ev: { t: 'tool', name: 'write' } },
  { name: 'celebrate', ev: { t: 'turn-end' } },
]

const nowMs = () => Number(process.hrtime.bigint()) / 1e6

// 死循环跑 ms 毫秒，返回 { ms/帧, 帧数, 平均 svg 字节 }
function run(engine, ms) {
  const t0 = nowMs()
  let n = 0
  let bytes = 0
  while (nowMs() - t0 < ms) {
    const f = engine.frame()
    bytes += f.svg.length
    n++
  }
  const el = nowMs() - t0
  return { msPerFrame: el / n, frames: n, svgKB: bytes / n / 1024 }
}

const results = []
for (const s of SCENARIOS) {
  const engine = createEngine(ROOT)
  try {
    if (s.ev) engine.ev(s.ev)
    const warm = run(engine, WARM_MS)   // 热身帧不计入
    const r = run(engine, MEASURE_MS)
    results.push({ state: s.name, ...r, engineState: engine.state, warmKB: warm.svgKB })
    console.log(
      `${s.name.padEnd(10)} ${r.msPerFrame.toFixed(3).padStart(7)} ms/帧  ` +
      `${String(r.frames).padStart(6)} 帧  ${r.svgKB.toFixed(2).padStart(6)} KB` +
      (engine.state === s.name ? '' : `  [注意: 引擎态=${engine.state}]`)
    )
  } finally {
    engine.dispose()
  }
}

const total = results.reduce((a, r) => a + r.msPerFrame, 0)
console.log(`root=${ROOT}  ms=${MEASURE_MS} warm=${WARM_MS}  合计 ${total.toFixed(3)} ms/帧`)
if (process.argv.includes('--json')) console.log(JSON.stringify(results))
