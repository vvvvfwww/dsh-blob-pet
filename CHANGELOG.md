# Changelog

## 0.9.3（2026-11-28）— 补上素材来源致谢，工程收口

这一版**不动任何动画与行为**，只把「形象引擎从哪来」写清楚，并把项目状态收口。

- **新增 [`NOTICE.md`](NOTICE.md)**：把 `web/grok/` 与上游
  [blessonism/grok-icon-study](https://github.com/blessonism/grok-icon-study) 的对应关系摊开写——
  8 个模块里 `math.js` / `tricks.js` 未改、`geometry-data.js` 改 1 行表头、`tables.js` +1 行，
  `fx.js`（+11/−2）、`pose.js`（+31/−2）、`eyes.js`（+239/−11）、`character.js`（+747/−95）
  为扩展（按忽略 CR 的 `diff -wB` 计数）；同时转述上游的权利声明，并明确 MIT 只覆盖
  本项目自己写的代码、不覆盖 `web/grok/`。
- **README 新增「致谢」**：点名上游仓库提供了全部素材（25 套眼睛 / 18 种身形 / 11 色板的几何数据、
  状态表与节奏表、弹簧与 overlay 绘制），并在「实现分工」处就标明引擎出处，不再像以前那样
  只写"形象引擎 = `web/grok/` 下的 8 个模块"、看不出它是分支。
- **图鉴与离线版页脚带来源**：`web/gallery.html` 的 `<footer>` 加了指向上游的链接
  （`footer a` 用 `color:inherit` 跟随主题色），`tools/build-offline.cjs` 的页脚替换串同步改掉——
  离线版仍然是纯静态、无 `<script src>`/`<link>`/网络请求。
- **一致性门禁兜住致谢**：`tools/check-consistency.cjs` 新增第 9 组断言——`README.md` 与
  `NOTICE.md` 必须同时提到上游仓库地址、`package.json` 的 `files` 必须含 `NOTICE.md`。
  删掉致谢、漏打包、或把 `NOTICE.md` 改名，都会让 `npm test` 第一段直接 FAIL。
- **版本号 0.9.2 → 0.9.3**（`package.json` 是真源，宿主 `/state.version` 与网页徽标跟着走）。
- 验收：`npm test` 四段全绿；`npm run build:offline` 产出的单文件仍无外部依赖。


## 0.9.2（2026-11-28）— 帧成本、帧通路与一批工程债（不动动画）

这一轮只改「每帧多贵、帧怎么送、出问题怎么查」，表情/弹簧/节奏/图鉴卡数一个都没碰。
来源是一次盲评的两份方案，合并记录见 `docs/优化方案-0.9.2.md`。

- **写文件态单帧 9.687 → 0.571 ms（−94%）**：`web/grok/character.js` 的 pencil overlay 每帧
  都在重算一条输入完全静态的轮廓（`closedSpline(overlayRing('pencil', R, tear))`），
  CPU profile 里 `polarRing` 单独占 82.3%。改为按 `ovKind + R + tear` 缓存；`engine-core.cjs`
  的 `resolveOne()` / `esc()` 加「不含标记直接返回」快路径（三个 `indexOf` 代替三次全串 `replace`）。
  五态合计 15.507 → 5.540 ms；稳态主体路径与 0.9.1 逐字节一致。
- **修「画面是冻的」**：帧泵在 `frameClients` 为空时直接 return，而原生窗每条连接只活几毫秒，
  定时器几乎撞不上「有连接」的瞬间。用真 Python 客户端复现：3 秒收到 53 帧、**去重后只有 1 张**。
  现在断流后保留 2 秒宽限（只推进引擎、缓存最新帧），实测去重后 14.7 张/秒。
- **帧率协商**：`/frames?fps=N`（默认 25、上限 30）替代固定 16 ms 的 62.5 fps；
  原生窗请求 25 fps，生产量 −60%，无订阅者 2 秒后停摆。
- **启动/退出不再卡主线程**：`where pythonw` / `tasklist` / `taskkill` 全部异步化（原来两处 `execSync`
  在 listen 回调与 dispose 里同步跑 50–300 ms）；端口区间被占时回退临时端口。
- **配置原子写**：`tmp + rename`；读到坏 JSON 自动留 `.bak-<时间戳>` 再回默认（以前静默清空）。
- **事件桥**：`pending` 加 TTL 5 min + 上限 500；SSE 写前看背压；正文节流按会话分桶；
  主会话在空闲时跟随新的 `turn/start`。
- **静态资源**：两套等价路由合并成一个实现，加 ETag/304 与 gzip/br（`pet.js` 261.7 KB → 81.0 KB gzip）。
- **单一真源**：新增 `tools/engine-manifest.cjs`（引擎清单 + 版本），`lib/index.js`、`engine-core.cjs`、
  `smoke.cjs` 全部改用它；`web/pet.js` 的版本号改由 bundle boot 段注入（徽标不再是 0.8.9）。
- **可观测与门禁**：`/state` 增 `fps / framesProduced / frameMsAvg / pending / native{...} / rssMB`；
  新增 `npm test`（一致性 → 冒烟 → 宿主链路 → 新契约）、`npm run bench`（分状态基准）、
  `tools/check-consistency.cjs`、`tools/contract-test.cjs`；`native-smoke` 在没有 PySide6 时改为
  跑不需要 python 的两段 + 明确 SKIP，不再直接失败。
- **做成可直接安装的插件包**：补 `locale/en.json`、`locale/zh.json`（`meta.title`/`meta.description`/
  `meta.detail`）、`icon.svg`、`docs/DETAIL.md` + `docs/DETAIL.zh.md` + `docs/preview.svg`；
  `package.json` 增 `exports`（`.` / `./locale/*.json` / `./icon` / `./package.json`）、
  `repository`/`homepage`/`bugs`/`engines`，并把这些资源都加进 `files`——
  以前 `exports` 缺失、没有 locale 与图标，Plugin Manager 里只能看到包名和默认图。
- **没有 Python 也能用**：原来找不到 `pythonw` 只在控制台 warn，用户侧就是"装完什么都没发生"；
  现在自动退回网页团子（`/state.native.fallback = "web"`），并在日志里说明怎么装 PySide6。
- **check-consistency 加插件元数据断言**：locale 字段、detail 文档"只有一行图片"、图标 ≤256KiB 且无
  `<text>`/`<script>`、`exports`/`files` 是否覆盖 locale/docs/icon、`cordis.patch.yml` 的
  `insert.name` 是否等于包名（不等就装不上）。
- **稳定性验收（20 轮 + 耐久）**：新增 `npm run soak`（20 轮串行 + 每轮探端口/临时目录/配置污染，
每 5 轮跑一次真 Python 客户端）与 `npm run endurance`（150 s + 800+ 次连断，强制 GC 判泄漏）。
这一轮把测试套件自己的 4 个洞也炸出来并修掉：**`dispose` 后 sidecar 仍在应答**（`close()` 不关 keep-alive
连接，补 `closeAllConnections()`；测试侧改 `agent:false`）、`host-test` 失败会污染真实
`~/.dsh/blob-pet.json`（改 `try/finally`）、`host-test` 一半输出只是 `console.log`（全改真断言）、
`listenAt` 重试累积监听器（会重复写 rendezvous / 重复开窗）。另修 `stopPump` 不清宽限定时器、
热重载不删 `require.cache`（改 `engine-core.cjs` 其实没生效）。
结果：20/20 轮全绿，`writing` 0.560–0.587 ms，0 端口泄漏、0 临时文件增量、配置未被污染；
耐久强制 GC 后堆增长 0 MB，823 次连断全部回收。
- **待真机验证**：`BLOB_PET_FRAMES=stream`（一条常驻 NDJSON 流，替代每秒 25 次短连接）已实现但默认关闭，
  需在有 PySide6 的机器上跑 10 分钟 soak 后再切默认。

## 0.9.1（2026-11-17）— 修 0.9.0 引入的 `keepBody` 默认值（图鉴特效态全变黑盘）
- **现象**：图鉴（`web/gallery.html`，39 张卡）和网页团子里，凡是 overlay 特效状态——
  `thinking` / `progress` / `radar` / `orbit` / `writing` / `alerting` / `uploading` /
  `loading` / `powering-down` 等——都变成一颗纯黑圆盘，连眼睛都没有。
- **根因**：0.9.0 把 `web/grok/character.js` 的 `this.keepBody = !!opts.keepBody`（上游默认
  **false**）改成了 `opts.keepBody ?? true`。overlay 特效（dots / rings / parts / glyphs）
  是插在 `bodyGroup` **之前**的，被不透明的身体挡着；浏览器里正是靠 `bodyW = 1 - yl` 把身体
  随特效强度（`yl = overlay.x`）缩掉才露出特效。`keepBody = true` 让身体永远满幅
  （`bodyW = 1`、`wre = 0`），特效全被盖住；同时 `eyes.js` 在 `overlayX >= 0.5` 时按设计收起
  眼睛，于是成了"黑盘无眼"。
- **修复**：恢复上游语义 `this.keepBody = !!opts.keepBody;`。唯一需要 `keepBody: true` 的宿主
  是 `tools/engine-core.cjs`（QtSvg 桥：粒子序列化后不可见，身体一缩就只剩黑点），它本来就
  显式传了 `keepBody: true`；`web/gallery.html`、`web/pet.js`、`tools/smoke.cjs` 都不传。
- **验证**：用 `driven` 模式确定性步进（`b.step(1/60)`，browser headless 加
  `--virtual-time-budget` 只会跑一帧 rAF，截出来的都是"第一帧快照"，不能当证据）逐格重截
  39 态 × 明暗两套，并与上游 `a51f2eb` 引擎同参对照——逐格一致，只差动画相位。
  `smoke` / `native-smoke` / `host-test` 全绿（QtSvg 侧帧协议与 mask 未受影响）。

## 0.9.0（2026-11-16）— 修滚轮缩放、睡眠链自锁、sidecar 断连与一批审计问题
- **`LICENSE` 只留标准 MIT 正文**：`web/grok/` 的附加条款整段删除（连分隔线和标题）。
- **文档按实测校对**（错的是文档就改文档，不改代码）：
  - 状态数「39 态」→ `GROUPS` 39 + 运行期注入 `singing`/`dancing`/`giggle` 3 = **42 个能被
    `setState` 列出的状态**；本插件映射其中 38 个，`surprised`/`angry`/`curious`/`notifying` 未接。
  - overlay「15 种、用到 12 种」→ **定义 14 种、全部用到**；`paint()` 只派发 12 个绘制器，
    `ball`/`whirl` 只通过 `extras()` 驱动物理。
  - 空闲睡眠链「4/5/12 分钟」→ **4 / 6 / 12 分钟**（`web/pet.js` 的 150s / 270s / 630s 叠在 90s 空转之上）。
  - 「无订阅者时引擎循环自动停摆」→ 停摆判断在 `lib/index.js` 的 `ensureEngineLoop()`
    （16ms `setInterval`，`subs.size === 0` 直接 return）；`engine-core` 本身是拉模式，没有循环可停。
  - 「16ms 推一帧」→ `engine-core` 是拉模式（调用方调 `frame()` 取帧），只有独立进程壳
    `tools/render-bridge.cjs` 里有 `setInterval(frame, 16)`。
  - 「除 keepBody 外引擎未做修改」→ 不成立，如实列出 `engine-core.cjs` 的运行期注入：
    `EYE_PLAYLIST`/`EYE_HOLD_MS`/`BLINK_MS` 补 `singing`/`dancing`/`giggle`、overlay MAP 补
    `singing→wave`/`dancing→orbit`、`GROUPS` 推进 Reactions 组（16 → 19）。
  - 序列化成本「~0.15ms/帧」→ 本机实测 `render-bridge --bench` **0.22–0.23 ms/帧**，按 8ms 节拍
    推进（弹簧真的在动）时 `engine-core.frame()` **平均 0.61 ms / 中位 0.58 / p95 1.05**
    （Windows / node v24.20.0 / 空闲状态）；`--bench` 那个数是空载紧循环，弹簧不动、`Date.now()`
    几乎不前进，测的是"没干活"的序列化成本，机器一忙就翻倍，不是基线。
  - `tools/native-smoke.cjs` 重写成五段真链路：`engine-core` 进程内建引擎灌事件拉帧（查
    `labelMs`/`state`/`dispose()` 幂等）→ `render-bridge` 薄壳行协议 → QtSvg 逐状态解析并抽像素
    → 离屏 `PetWindow`（滚轮 `angleDelta`/`pixelDelta`、点击穿透 mask 开合）→ `pet-native.py` AST。
    全程 `QT_QPA_PLATFORM=offscreen` + 临时 `DSH_HOME`，不弹窗、不改真实配置。
- 修滚轮缩放：PySide6 6.12 的 `QWheelEvent` 没有 `angle()`（Qt5 残影），只认 `angleDelta()`；
  触摸板常常只给 `pixelDelta()`。两条路都接上，滚轮调窗口尺寸恢复。
- 修睡眠链自锁：`engine-core.cjs` 的 `sleepTick` 四条分支都以 `S.napping === 0` 为前提，
  240s 把 `napping` 置 1 之后其余分支永远为假 → `sleeping`/`powering-down` 曾是死代码，
  `wasDown = S.napping >= 2` 也永不为真。改成按 idle 时长算等级（>240s / >360s / >720s）且只单向递增。
- 修视线偏移：`cmd({cmd:'pointer'})` 把 nx/ny 映射到 SVG 用户坐标时漏掉 viewBox 原点 `-15`，
  视线整体偏右下 15px；改成 `114.5 + nx*129.5`。
- sidecar 断开不再退出窗口：`pet-native.py` 取 `/frames` 失败只按退避重试，宿主重启后窗自动接回，
  不再连带把窗口关掉。
- `flattenPath` 补二次贝塞尔 `Q` 分支（`C` 分支留原样，采样步长按控制多边形总长走）：
  楔子等 4 种身形的轮廓靠铅笔 overlay 绕身形描边，缺 `Q` 时会退化成折线/断线，现在恢复。
- `tools/render-bridge.cjs` 合并成 `engine-core` 的薄壳：引擎与「事件 → 状态」映射只留一份
  （原先两份实现，各修各的，已经漂移过），壳只做 stdin/stdout 的 JSON 行转接，`--bench` 也复用同一个 `frame()`。
- `engine-core` 增 `dispose()`：`timers` Map 统一登记 `setTimeout`/`setInterval`，
  宿主重载或关闭时一次清干净，不再残留定时器。
- vm 取消字符串代码生成：`vm.createContext(sandbox, {codeGeneration:{strings:false, wasm:false}})`，
  并把 `setTimeout`/`setInterval`/`clearTimeout`/`clearInterval` 换成上下文内函数转交，
  堵掉 `setTimeout.constructor('return process')()` 这类逃逸。
- `/frames` 每帧带 `labelMs`（气泡剩余毫秒）：原生壳不再自己猜时长，`BUBBLE_MS_DEFAULT = 5000` 只兜底。
- 点击穿透：透明区域不再吃鼠标事件（`setMask(QRegion(...))` 只留角色外框，气泡/拖拽/弹跳时放开到整窗；
  状态没变不反复 `setMask`）。
- 日志脱敏与轮转：`redact_token()` 让 token 只留前 4 位，`_rotate_log()` 按大小轮转。
- 队列上限：帧/事件队列改成 `queue.Queue(maxsize=...)`，宿主卡住时丢旧帧而不是无限吃内存（并记一条日志）。
- `SVG_AR` 首帧起按真实 viewBox 解析（默认 354/349 兜底），不再假定固定宽高比。
- 眼睛混合补 `lid`：自定义眼（`customEyePolys`）也接 `lid`（`open = lid == null ? 1 : clamp(lid, 0.04, 1.5)`），
  持眼 / 手动模式下眼睛也会眨；`LEN_CACHE`（WeakMap）缓存 `getTotalLength()`，去掉每帧重算。
- `keepBody` 默认开启（`opts.keepBody ?? true`）：overlay 激活时身体不再缩成小黑点，显式传 `false` 仍然生效。
- `gallery` 懒初始化：`IntersectionObserver` 进视口才构造 `GrokCharacter`（提前 200px），
  离开视口 1.5s 后 `setPaused(true)`——78 个实例的 rAF 不再同时空跑；`character.js` 顺带把
  `pointermove` 监听改成按需挂/摘（`_syncPointer()`），并修 `color-scheme`，让 `light-dark()` 墨色跟着深浅色走。
- `tools/host-test.cjs` 跟着 `lib/index.js` 的口径走 `process.env.DSH_HOME || os.homedir()/.dsh`：
  在 `DSH_HOME` 指向别处的机器上不再 token 对不上（`/cmd` 全 403、`tapIndex` 不注入、实测 exit 1）。

## 0.8.9（2026-11-13）— 眼睛大小放宽到 60–150%
- 0.8.7 把眼大小卡在 75–105%，理由是「再大就变细线」。根因是引擎的宽度上限
  `Hee = Math.min(Hee0*tuneW*tuneS, _ee/pulse)`，而 `_ee = clamp((l1-pre)/(a1+o1), 0.35, 4)`
  **正比于两眼间距**：只放大不拉间距，宽度到顶后只剩高度在长 → 那条细线。
- 于是不再硬改引擎，而是让眼距跟着放大走：`eyeForEngine()` 用
  `spacing_eff = clamp(base * √max(1, 左size, 右size), 20, 46)`。
  1.5 倍眼 → 间距只 ×1.22（35→43），既抬高上限又不会把眼睛甩到剪影外。
- 面板「眼大小」滑杆 60–150%（step 2），`readEye()` 的夹取区间同步放宽到 0.6–1.5，老存档不受影响。
- 实测（190px、blob 与 egg）：默认 / 110% / 130% / 150% 逐级变大且比例正常；
  150% 时右眼贴近剪影边缘仍可见；间距 > 48 才会被裁，故上限取 46。
- 面板提示改成「放大时眼距会自动跟着拉开」。

## 0.8.8（2026-11-13）— 面板外观同步到原生桌面窗
- 以前面板只管网页团子，原生窗永远固定 `blob` + 默认渐变。现在两边共用一份外观：
  - 面板改大小/身形/墨色/渐变开关/眼睛 → `POST /blob-pet/look`（`web/pet.js` 里 400ms 防抖合并）；
  - 宿主写 `~/.dsh/blob-pet-look.json` 并立刻 `cmd({cmd:'look'})` 套到宿主内引擎（`lib/index.js`）；
  - `tools/render-bridge.cjs` 每秒比对文件 mtime，变了就 `applyLook()` —— 原生窗跟着变，不用重启；
  - 引擎创建时先读一次文件，重启不丢外观。
- `applyLook()` 语义：`size`（60–200 夹紧）/ `shape` / `ink`（`{from,to,angle}`）/ `grad`
  （`false` = `setInkGrad(null)` 回纯色，`true` 且没自定义色 = 主题默认渐变）/ `eye`（`null` = 恢复默认）。
- 新增 GUI 路由 `GET|POST /blob-pet/look`；sidecar 侧仍走 `/cmd?c=look&v=<json>`。
- 原生窗的尺寸**不受**面板「大小」影响：窗口尺寸由滚轮单独调（存 `blob-pet-view.json`），
  实测 `setSize()` 只改 `sizePx`/CSS transform，桥序列化出的 `viewBox` 恒定 `-60 -85 349 354`，
  所以 size 传过去在原生侧是无害的空操作（保留在文件里只为状态完整）。
- 测试：`tools/host-test.cjs` 增加 look 路由断言（GET 200 / POST 写文件且 shape、size、ink 落盘），
  look 文件走临时路径不碰真实外观；bridge 端到端验证身形 `blob→egg` 变化、自定义墨色进 `stop-color`、
  `grad:false` 后身体 `fill` 回到 `#000000`；网页侧验证启动推一次、滚轮/改身形/选色/拖眼距都会合并推送。

## 0.8.7（2026-11-13）— 眼睛微调回来了，而且不再冻住动画
- 关键发现：`web/grok/eyes.js` 的 `paintEyes()` 本来就吃 `opt.tune`（`eyes.js:51-58,86-95`）——
  眼距按 `tune.spacing/35` 缩放眼间距、每只眼按 `width/height/size/angle/x/y` 缩放并旋转，
  全部乘 `mix`。所以微调不必借用「捏住团子」的静态眼形分支（`blendCustomEyes`），
  可以直接作用在**会动的那双眼睛**上：眨眼 / 眼形轮换 / 追踪都不受影响。
- `web/grok/character.js`（团子补丁，1 处）：`paintEyes({...})` 参数里
  `tune: null, manualHold: false, manualMix: 0` → `tune: this.eyeTune, manualHold: false,
  manualMix: this.eyeTune ? 1 : 0`。
- `web/pet.js`：面板「眼睛微调」6 行回归（眼距 / 左·右·复位 / 眼大小 / 眼宽 / 眼高 / 眼斜角），
  写 `localStorage['dsh-blob-pet-eye']`；全默认时 `setEyeTune(null)`，保证默认外观与 0.8.6 逐字节一致。
- 调过的参数**会一直生效**（不只是面板开着时）：面板开合不再切任何模式，团子始终在动画里。
- 滑杆收进**实测**安全区间，读旧数据也按同样区间夹：
  眼距 20–40、眼大小 75%–105%、眼宽 16–24、眼高 40–56、眼斜角 ±15°。
- 为什么区间这么窄（逐参数截图对比得出的结论，别随手放宽）：
  - `眼大小 > 105%` 眼睛会被拉成**细线**——引擎里 `Hee = min(Hee0*tuneW*tuneS, _ee/pulse)`，
    默认姿态下 `_ee` 几乎没有余量，`tuneS` 一大就只有高度在长、宽度被夹死；
  - `眼距 > 40` 会被身体轮廓裁掉半边（眼睛贴在头部剪影边缘）；
  - 单独放大眼宽/眼高到 60 以上也会顶到剪影。
- 实测：面板开 `hold:false`、`distinct900`（900 帧里不同的眼睛 d 值）tune 后 228 / 关面板 283 → 动画照旧；
  重载后 `bot.eyeTune = {spacing:48, left.size:1.2}` 且 `distinct900 = 132`；smoke / native-smoke / host-test 全绿。
- VERSION bump 0.8.6 → 0.8.7。

## 0.8.6（2026-11-12）— 撤回眼睛微调，只留换身形
- 0.8.5 的眼睛微调会让团子的眼睛**彻底不动**：引擎里那套「单眼微调」是把手动捏住团子时
  才走的分支（`blendCustomEyes`），它画的是按参数投影出来的静态眼形，我用
  `eyeMix = max(holdMix, eyeTune ? 1 : 0)` 让它常开，于是常态渲染也切到了这套静态眼形，
  眨眼 / 眼形轮换 / 追踪全部失效。先整块撤掉，眼睛回到 0.8.4 的动画行为。
- `web/grok/character.js` 恢复成 0.8.4 的内容（与 `c644df6^` 逐字节一致，已用 git diff 校验）；
  `web/pet.js` 删掉「眼距 / 眼睛左右切换 / 眼大小 / 眼宽 / 眼高 / 眼斜角」六行与相关持久化
  （不再有 `dsh-blob-pet-eye`、`setEyeTune`）。
- 保留 0.8.5 的**形状**下拉（18 种身形，`localStorage['dsh-blob-pet-shape']`）：它走的是引擎
  `setShape()`，不碰眼睛渲染。
- 实测：面板 7 行、高 256px、`errs: []`、选「蛋」后 `bot.shapeName === 'egg'`、`bot.eyeTune` 为 null；
  smoke / native-smoke / host-test 全绿。
- VERSION bump 0.8.5 → 0.8.6。

## 0.8.5（2026-11-12）— 面板加「换身形」和「眼睛微调」
- 面板新增「形状」下拉：18 种身形（团子 / 卵石 / 豆子 / 蛋 / 方圆 / 药片 / 胶囊 / 圆柱 /
  六边 / 宝石 / 晶体 / 楔子 / 盾牌 / 圆顶 / 拱门 / 云朵 / 水滴 / 叶子），选项就是几何数据里的 key，
  换形状走引擎的 `setShape()`（弹簧过渡），存 `localStorage['dsh-blob-pet-shape']`。
- 面板新增眼睛微调：眼距（0–150）+ 「左 / 右」切换 + 眼大小（35%–220%）/ 眼宽 / 眼高 / 眼斜角（±45°），
  每只眼单独存，写 `localStorage['dsh-blob-pet-eye']`（JSON `{spacing,left,right}`），
  走引擎的 `setEyeTune()`；「复位」只复位当前选中的那只眼，「恢复默认」把身形和两只眼一起复位。
- 引擎补一处：`character.js` 里眼睛微调原来只在「手动捏住」（`holdMix > 0.002`）时才混入，
  现在改为 `const eyeMix = Math.max(holdMix, this.eyeTune ? 1 : 0)`，没有捏住时也生效。
  默认参数（眼距 35 / 20×50 / 100% / 0°）与原画几乎一致：全画面差异 0.21%（采样 2px 步长）。
- 面板内容变多，加了 `max-height:min(74vh,470px); overflow-y:auto`，面板高 418px、在 700px 视口内完整可见。
- 实测：形状下拉 18 项、选「蛋」后 `bot.shapeName === 'egg'` 且身体 path 变化；眼距 95 / 左眼 190%·宽 34·斜 25°
  只影响左眼，切「右」后右侧单独变、左侧保持；复位右侧后回到 20×50；localStorage 两个键都写入；`errs: []`。
  以 `pre=tablet` 走构造期加载时，身形宽度 297px vs 团子 273px（明显变宽，证明 geo 渲染链路正常）。
- VERSION bump 0.8.4 → 0.8.5。

## 0.8.4（2026-11-12）— 面板里加渐变调色
- 面板新增「渐变」行：两个原生取色器（下端色 → 上端色）+ 一键对调；
  取色器 `input` 事件实时生效，同时写入 `localStorage['dsh-blob-pet-ink']`（JSON `{from,to,angle}`）。
- 新增 7 个预设色板（墨 / 石墨 / 藏青 / 苔绿 / 紫檀 / 赭石 / 霞），点一下整套换色；
  当前生效的那组带描边高亮。选色会自动把「主题渐变」打开。
- `inkFor(scheme)` 改为「用户自定义色优先，没有才用按主题的默认色」：
  `const inkFor = (s) => customInk || themeInk(s)`；「恢复默认」会清掉自定义色回到主题色。
- 面板贴近屏幕顶端时自动翻到团子下方展开（`getBoundingClientRect().top < 8` 判定），不再被裁。
- 实测：点「藏青」后 `<stop>` 的 `stop-color` 变为 `#061021 / #4f7fc4`、`__blobInk().fill` 仍是 `url(#…)`、
  localStorage 写入正确、面板 224×227 在 900×620 视口内完整可见、`errs: []`。
- VERSION bump 0.8.3 → 0.8.4。

## 0.8.3（2026-11-12）— 渐变对比度拉大 + 启动自报版本
- 渐变两端的颜色拉开：#000000 → #5b6070（浅色）/ #0b0c10 → #8f97a2（深色）。
  90px 高的身体上下亮度差从 27.9 提到 **57.2**（0–255 亮度，实测值），肉眼能看清是渐变而不是纯色。
- 启动时气泡自报 `v0.8.3 · 渐变开`（渐变被关过则显示 `渐变关（右键开）`），2.6 秒后消失：
  不用开面板、不用开控制台就能确认浏览器跑的是哪一版、渐变开没开。
- VERSION bump 0.8.2 → 0.8.3。

## 0.8.2（2026-11-12）— 面板显示版本号、滑杆可拖、渐变每帧兜底
- 面板标题右侧加了版本徽标（`团子设置 v0.8.2`）：一眼确认浏览器拿到的是哪一版，
  排查「改了没生效」不用再翻控制台。
- 面板内 pointerdown/pointermove/pointerup/click/wheel 全部 stopPropagation：
  即使外层逻辑有遗漏，点滑杆也不会被 `setPointerCapture` 抢走指针（这正是滑杆能点不能拖的原因）。
  实测：滑杆按下时 root.hasPointerCapture === false、团子没位移、状态不变。
- `_paint` 每帧把内联 `fill: url(#…)` 重写一次（原来只在 setColor/setInkGrad 时写）：
  宿主页面 CSS 抢 fill 也压不掉渐变，实测有 `#blob-pet-root svg path{fill:#26262a}` 覆盖时
  `__blobInk()` 仍返回 `fill: url(#grok-ink-…)`。
- VERSION bump 0.8.1 → 0.8.2。

## 0.8.1（2026-11-12）— 修面板点击串味、渐变被样式压掉
- 面板上的 pointerdown / pointermove / pointerup 一律早退：点滑杆、点开关不再被当成
  「摸头」或「拖拽捏团子」，团子状态保持不动（实测点击后 state 仍是 idle、无气泡）。
- 渐变改用**内联 style** 也写一份（character.js `_paintInkGrad` / setColor 纯色分支）：
  SVG 的 presentation attribute 会被外部 CSS 压掉，内联样式优先级更高。
  实测有 `#blob-pet-root svg path{fill:#26262a}` 这种覆盖时，渐变仍生效（顶部 60.6 / 底部 32.7）。
- 加自检入口 `window.__blobInk()`：控制台敲一下就能看到 grad / fill / style / size / scheme。
- VERSION bump 0.8.0 → 0.8.1。

## 0.8.0（2026-11-12）— 右键设置面板
- 右键团子弹出设置面板：大小滑杆（60–200px，拖动即时生效并存 localStorage）、主题渐变开/关、
  跟随鼠标开/关、恢复默认、藏起来。
- 开关持久化键：`dsh-blob-pet-grad`、`dsh-blob-pet-follow`；「恢复默认」回 90px + 两个开关都开。
- 交互细节：面板内滚动不缩放团子；右键不再触发拖拽；点面板外或按 Esc 关闭；深浅色沿用
  --bp-ink / --bp-paper（实测深色下 --bp-paper = #232428）。
- 回归：滑杆 180 → 恢复默认 90；关渐变后身体 path 的 fill 由 `url(#…)` 变为纯色、再开回渐变；
  「藏起来」置 display:none；全程无 JS 报错；smoke / native-smoke / host-test 全绿。
- VERSION bump 0.7.0 → 0.8.0。

## 0.7.0（2026-11-12）— 引擎跟进 web 分支 + 三样加料
- 引擎整体升级到上游 `web` 分支（d764946，15 个提交）：character.js 857→1446 行、
  eyes.js 218→424、pose.js 409→411、tables.js +1、fx.js +1（math/tricks/geometry-data 逐字节未变，
  25 眼 / 18 身形 / 11 色 / 39 状态表原样）。
  新增 16 个公开 API：step / flushPerformance / freezeNow / holdFrame / orbitGaze / parts /
  playback / seekEye / setAutoTricks / setEyeTune / setInkGrad / setManualHold / setManualOffset /
  setPlaylistHold / setPose / setSize；构造项新增 driven（外部时钟、可离线逐帧）、geo/playlist 注入、
  frameHalf / fitBox / scheme。_paint 每帧按 shrink/zoom 写 svg viewBox（overlay 缩放按实际像素收敛），
  eyes.js 新增单眼微调 + 四元数头部投影，pose.js 支持 extra.prev（任意帧 seek 不跳变）。
- 重打 keepBody 补丁（character.js:148 / 1295-1302）：不补则 overlay 状态身体缩成粒子环，
  QtSvg 序列化后塌成小黑点（0.6.0 的坑）。
- pose.js 补回自定义三连 singing / dancing / giggle 的 case（上游没有这三个）。
- 加料① 滚轮调大小：网页端 60–200px，记不住会污染仓库，存 localStorage `dsh-blob-pet-size`；
  原生窗沿用 90–420px + ~/.dsh/blob-pet-view.json。
- 加料② 捏团子：拖拽时按位移喂 setManualOffset（tx/ty 上限 30、spin 上限 26，随尺寸反比缩放），
  松手 setManualHold(false)，偏移由 manualMix 弹簧收回。
- 加料③ 主题渐变：setInkGrad 跟随浅/深色（浅 #0a0b0d→#43464e，深 #101116→#6d7279，angle 0）。
  网页端每 4s 复查主题，原生桥在 scheme 切换时同步；QtSvg 实测顶部亮度 55 / 底部 33，渐变可见。
- 回归：smoke 39 状态全过；native-smoke 154 帧 + QtSvg 三帧非空 + py AST OK；host-test 全绿；
  原生逐帧身体覆盖率 旧 1210–1311 / 新 1214–1308（keepBody 有效，无塌缩）。
- 已知差异：网页端 90px 因 sizePx<120 走 fitBox 分支、不再加 CSS scale(1.04)，比旧版小约 4%；
  原生窗不传 sizePx 走老路径，尺寸与之前一致。
- 备份：升级前的旧引擎留在 .bak-engine-061/（未入库）。VERSION bump 0.6.1 → 0.7.0。

## 0.6.1（2026-11-11）— 彻底移除独立窗 + 引擎创建回归修复
- 移除浏览器 --app 独立小窗（B 套）：删 web/standalone.html、删 lib/index.js 的
  /standalone 路由 + sidecar /events SSE 订阅（sbClients）+ bundleDoc standalone 参数；
  gallery.html 的 ?pet=1 独立小窗分支（93 行）、pet-mode 样式块、pet.js 的 SB（浏览器窗）死分支全清。
  团子只走内嵌 PySide 原生窗（A 套 PySide 桥窗已在 0.6.1 前段移除）。
- **修复 v0.6.0 引入的引擎创建回归**：升级块误写 `sandbox.GROK_TABLES`（undefined），
  而 tables.js/fx.js 把表挂在 window（= engine-core 的 winStub），导致 createEngine 抛
  `TypeError: Cannot read properties of undefined (reading 'EYE_PLAYLIST')`——
  整个 vm 引擎从未创建成功，所有 /cmd、broadcast 事件静默失败（try/catch 吞错）。
  改为写 `winStub.GROK_TABLES/GROK_FX` 后 /cmd dragging/drag-end/pet/show 全过。
  native-smoke（走 render-bridge，win 正确）此前未暴露此 bug。
- host-test.cjs：sidecar /events SSE 断言改为「应 404」（路由已删）。
- VERSION bump lib/index.js 0.5.0 → 0.6.1。

## 0.6.0（2026-11-10）— 团子升级（引擎整体重写）
- 新状态三连：singing（唱歌摇摆）/ dancing（跳舞自转）/ giggle（咯咯抖动），
  事件驱动：turn-end 后 40% 概率唱歌或跳舞（约 2.6s），user 来消息后 30% 概率咯咯笑（约 1.9s），
  清醒摸头 25% 概率接咯咯笑；注册走 GROK_TABLES（EYE_PLAYLIST/EYE_HOLD_MS/BLINK_MS），
  引擎核心与回退桥同步（engine-core.cjs / render-bridge.cjs）。
- 修复存量渲染塌缩 bug：所有带 FX overlay 的状态（含原生 thinking）在 QtSvg 显示端缩成
  小黑点——overlay 设计是"身体缩成粒子环、粒子接管画面"，但浏览器粒子序列化后不可见。
  新增 keepBody 选项（character.js）：桌宠两端传 keepBody:true，overlay 激活时身体保持满幅。
  验证：singing/dancing/thinking 主组 scale≈1.0，native-smoke 148 帧全状态回归过，
  bench 0.15ms/帧 与基线持平（该数是空载紧循环里测的，真实成本见 0.9.0 条目）。
- web/grok/pose.js 同步 singing/dancing/giggle 三个 pose case。

## 0.5.0（2026-11-09）
- 内存优化：引擎从独立 node 子进程迁进 DSH 宿主进程（node:vm 沙箱，tools/engine-core.cjs），
  团子窗变纯显示端——进程树从 2 个（pythonw 90MB + node 76MB）减到 1 个（pythonw 60MB），
  总占用 166MB → 60MB，流畅度不变（8/8 采样）。
- sidecar 新路由：/frames?k=（NDJSON 60fps 帧流，主通道）、/pet?cmd=pet|show（摸头/表演）。
- 无订阅者时引擎循环自动停摆（不烧 CPU）。
- pet-native.py：BLOB_PET_INHOST=1 走 inhost 模式（不 spawn node）；
  --bridge 或无该环境变量回退本地桥（render-bridge.cjs 保留）。
- 60fps + 空几何跳过 + viewBox 扩边（跳起/overlay 不再被裁）+ 滚轮/菜单缩放（90~420px，
  记忆 ~/.dsh/blob-pet-view.json）+ 双击=表演（原"双击隐藏"易丢）。
- 假 DOM 补 remove()（修 fx 粒子回收 TypeError 导致的永久冻结）+ TICK_ERR 自愈泵 + 帧看门狗。

## 0.4.0
- 原生窗替代浏览器 --app 窗；单实例互斥锁；同步收窗。

## 0.3.x
- sidecar + Edge --app 独立窗（已弃用）；图鉴页 gallery.html。

## 0.5.1（2026-11-09 深夜）
- 「点了没反应」终版修复：cmd('pet'/'show') 补 armIdle()（睡着的团子被摸头后 16ms 内被打回
  sleeping 的时序 bug）；窗的模式探测从环境变量改为启动时 GET /state 读 inHost（detached
  spawn 的 env 传递不可靠，曾导致窗跑在 bridge 模式用旧桥引擎）。
- 诊断工具：pet-native.py 鼠标事件插桩（pet-input.log，press/release/pet sent）。
