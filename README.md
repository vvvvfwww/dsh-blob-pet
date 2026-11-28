# dsh-blob-pet · DSH 桌宠

挂在 DSH 界面右下角的黑色小团子：**跟着 agent 的真实活动换表情动作**。

## 它会做什么

| agent 状态 | 团子反应（引擎真实状态名） |
|---|---|
| 你发了消息 | `listening` + 弹一下（bounceOnce trick） |
| 模型推理中 | `thinking`（4 套眼睛轮换 + **dots 省略号 overlay**） |
| 模型出正文 | `dictating`（**wave 声波 overlay**，逐字念话） |
| 跑命令 | `working`；连续同类切 `searching`（6 眼快速搜寻） |
| 读写/搜文件 | `searching`（眼 15→9→3→20→12→18 轮换） |
| 写文件/改代码 | `writing`（**pencil 铅笔 overlay** + emphasis 强调） |
| 装插件/载依赖 | `uploading`（**dock 坞接 overlay**） |
| 读网页/压缩记忆 | `loading`（**whirl 漩涡 overlay**） |
| 派分身/组队 | `spawning`（**gather 汇聚 overlay**，2s 一循环） |
| 分身汇报 | `receiving`（**receive overlay**） |
| present 交付 | `sending`（**send 发射 overlay**） |
| 立目标/闹钟 | `radar`（**radar 雷达 overlay**） |
| 看团队 | `orbit`（**orbit 环绕 overlay**） |
| 排计划 | `progress`（**环形进度 overlay** + emphasis） |
| 问你问题 | 气泡「等你回话」（`ask_user_question` 事件只给 label）；`notifying` 状态没接，见下 |
| 等你批准 | `alerting`（**bang 惊叹号 overlay**） |
| 回合完成 | `celebrate` + **burstOnce 粒子爆发** → `proud` → `bored`；连续 3 次触发 **spinOnce 转圈** |
| 请求失败 | `scared` → `confused` → `sad` 三段哀悼 |
| 拖拽 / 松手 | `dragging` / 落下 `bouncing`（**ball 弹跳 overlay**） |
| 点一下摸头 | 5 连击轮换：`happy`→`playful`→`laughing`→`excited`→`shy` + bounceOnce |
| 空闲 90s | 引擎 onboarding 轮换（idle↔8 种表情，每 1200ms，含 wink 随机单眼眨） |
| 空闲 4 / 6 / 12 分钟（90s 空转之后再加 150s / 270s / 630s） | `drowsy` → `sleeping` → `powering-down`（**standby 待机 overlay**） |
| 睡着被叫 | 他真实的 `waking` 起床态（眼 13，800ms）+「啊？叫我？」 |

引擎里能被 `setState()` 显式列出的状态共 **42 个**：`web/grok/tables.js` 的 `GROUPS` 列了
39 个（Lifecycle 7 / Reactions 16 / Agent morphs 3 / Product lifecycle 13；运行期 Reactions 会被
推到 19），`tools/engine-core.cjs`
运行期又注入 `singing` / `dancing` / `giggle` 3 个。本插件映射了其中 38 个，没接的是
`surprised` / `angry` / `curious` / `notifying`。

overlay 侧：`web/grok/fx.js` 定义了 **14 种**（dots / orbit / radar / progress / gather / wave /
send / receive / dock / ball / whirl / pencil / bang / standby），且 **14 种全被用到**——但 `paint()`
只派发其中 12 个绘制器，`ball` / `whirl` 不进 `paint()`，只通过 `extras()` 驱动物理
（弹跳位移 / 旋涡收放）。spin/bounce/burst 三个 trick API 全接入。

## 实现分工

- **形象引擎 = `web/grok/` 下的 8 个模块**：`geometry-data.js`（几何数据：25 套眼睛 /
  18 种身形 / 11 色板）、`math.js`、`tables.js`（`EYE_PLAYLIST` / `EYE_HOLD_MS` /
  `BLINK_MS` 节奏表、`SPRINGS` 弹簧参数、`GROUPS` 状态分组、onboarding 轮换表）、
  `pose.js`、`tricks.js`、`fx.js`（overlay 与粒子）、`eyes.js`（画眼）、
  `character.js`（角色总装 + SVG 序列化）。这 8 个文件是引擎的静态主体，
  运行期还会被补进新状态（见下一条），不是只读的静态拷贝。
  **这 8 个模块来自 [blessonism/grok-icon-study](https://github.com/blessonism/grok-icon-study)
  的研究复刻**，本仓库在其上做了扩展（2 个文件未改、1 个 +1 行、5 个有增删），
  逐文件差异与权利边界见 [NOTICE.md](NOTICE.md)。
- 本插件自己写的代码只有两层：
  - `lib/index.js`：DSH 宿主事件（session/event + assistant-stream）→ SSE `/blob-pet/events`；
    `tapIndex` + `webserver/index-inject` 双通道注入。
  - `web/pet.js`：agent 活动 → 他的状态名的映射表 + 气泡/拖拽/摸头交互。
- `/blob-pet/pet.js` 由宿主把 9 个文件拼成单文档下发（mtime 签名缓存，改任一文件刷新即生效；
  `lib/index.js` 的 `getEngine()` 把 `engine-core.cjs` 与 `web/grok/*.js` 的 mtime 一起算签名，
  所以只改引擎文件也会热重载）。
- 团子对引擎的改动有**两处**会影响行为（完整差异见 [NOTICE.md](NOTICE.md)）：
  - `character.js` 的 `keepBody`（`bodyW = 1`、`wre = 0`）——overlay 状态会把身体缩成粒子环
    （`bodyW = 1 - yl` → scale≈0.14），QtSvg 序列化后粒子不渲染，团子会塌成小黑点。只有
    `tools/engine-core.cjs` 建引擎时显式传 `keepBody: true`；浏览器侧（图鉴页、网页团子）不传，
    保持上游默认 `false`——overlay 特效画在身体之下，靠 `bodyW = 1 - yl` 把身体收掉才露得出来。
    0.9.0 曾把默认值翻成 `true`，结果图鉴里所有特效态都变成纯黑圆盘，0.9.1 改回。
  - `tools/engine-core.cjs` 的**运行期注入**（不改 `web/grok/*.js` 源码）：给 `GROK_TABLES` 的
    `EYE_PLAYLIST` / `EYE_HOLD_MS` / `BLINK_MS` 补 `singing`（眼 2/11/17/19/8）、
    `dancing`（17/21/2/8）、`giggle`（11/2/17）三个状态；给 `GROK_FX.MAP` 补
    `singing → wave`、`dancing → orbit`（复用现成的 overlay，不新增绘制器）；再把这三个名字推进
    `GROK_TABLES.GROUPS` 的 `Reactions` 组（16 → 19，宿主内引擎的状态表；图鉴页是浏览器静态加载
    `tables.js` 的，仍然只列 39 张卡）。
- 想换身形/颜色：网页团子直接右键面板选（见下节）；代码里是 `new GrokCharacter(svg, {shape, color})`，
  可选 `GROK_GEO.shapes` 里 18 种 × `palette` 里 11 色。

## 安装（三种方式，任选其一）

这是一个标准 DSH bundle 插件（`package.json` 里 `dsh.bundle.patch` 指向 `cordis.patch.yml`，
带 `locale/` 标题描述与 `icon.svg`），装法和其他插件一样：

**① 在 DSH 界面里装（最省事，推荐给普通用户）**

```text
插件（Plugins） → Add plugin → 填 GitHub 地址或本地目录
  github:vvvvfwww/dsh-blob-pet
```

**② 命令行从 GitHub 装**

```bash
dsh plugin --profile desktop add "github:vvvvfwww/dsh-blob-pet"
```

**③ 本地开发（改代码即时生效）**

```bash
git clone https://github.com/vvvvfwww/dsh-blob-pet.git
dsh plugin --profile desktop add "link:<克隆路径>/dsh-blob-pet"
```

卸载：

```bash
dsh plugin --profile desktop remove dsh-blob-pet
```

### 装完会看到什么

- **有 Python + PySide6**：DSH 启动时自动弹出透明置顶的团子窗。
- **没有 Python / PySide6**：**自动退回网页团子**（注入到 DSH 界面右下角），不会"装完什么都没发生"；
  想知道原因看 sidecar 的 `/state.native`（`reason: "pythonw-not-found"`、`fallback: "web"`）。
  想用原生窗：`pip install PySide6`，或用 `BLOB_PET_PYTHON` 指到具体的 `pythonw.exe`。
- Node 走 DSH 自带运行时，插件本身**没有任何 npm 依赖**、无需构建。

> 唯一的可选依赖是原生窗的 Python + PySide6（约 60MB 内存、约 3% 单核）。
> 不给也能用——只是团子从"置顶小窗"变成"网页右下角"。

## 原生桌宠窗（默认形态，不是浏览器/不是 web）

**DSH 启动 = 团子自动出现**，全程无浏览器窗口。**引擎跑在 DSH 宿主进程内**
（`node:vm` 全局隔离——不是安全边界，`tools/engine-core.cjs`），团子窗是纯显示端
（PySide6 + QSvgRenderer）——**没有 node 子进程**，整机只多一个 pythonw
（约 60MB 内存、约 3% 单核）：

```
DSH 宿主（引擎 + 42 态状态机，/frames NDJSON 默认 25fps）──▶ tools/pet-native.py（透明置顶窗）
        ▲ session/event / assistant-stream
        └── DSH 会话真实活动（user/推理/工具/批准/完成/失败）
```

- sidecar 路由：`/frames?k=`（ndjson 帧流，主通道）、`/pet?cmd=pet|show`
  （摸头/表演）、`/cmd`（拖拽/显示隐藏等交互）、`/state`（当前状态）、
  `/gallery`、`/grok/*`（图鉴资源）。
  另有 GUI 注入通道 `/blob-pet/*`（`/blob-pet/pet.js` 单文档、`/blob-pet/events` SSE），
  仅在 `{"gui": true}` 时启用；**没有 Python 时自动启用**（见上面「装完会看到什么」）。
- 帧泵在 `lib/index.js` 的 `retune()`：节拍 = 订阅者要的最高 fps（`/frames?fps=N`，默认 25、上限 30），
  没有订阅者时**先保留 2 秒宽限**（期间只推进引擎、缓存最新帧，让短连接客户端也能拿到新鲜画面），
  2 秒后彻底停摆。`engine-core.cjs` 自己没有任何停摆/定时逻辑——它是**拉模式**：
  谁调 `frame()` 谁推一帧，推进与节流都由调用方决定。
- 生命周期：spawn 带 `--parent-pid`，DSH 宿主退出 → 窗自退；插件 dispose 也按
  pid（tasklist 校验 python 才杀）收窗；DSH 重启先收旧窗再开新窗。
- 交互：拖窗=移动；点一下=摸头（5 连击 happy/playful/laughing/excited/shy）；
  双击=表演（playful+弹跳+转圈+粒子）；**滚轮=无级缩放**（90~420px，右下角锚定，
  尺寸记忆在 `~/.dsh/blob-pet-view.json`）；右键=尺寸预设/图鉴入口/显示隐藏/退出。
- 渲染真源：引擎只跑在 DSH 宿主内（`engine-core.cjs`，node:vm 全局隔离、非安全边界），窗是
  纯显示端，经 sidecar `/frames` 取帧。独立窗/本地桥回退/浏览器 --app 小窗模式均已移除（多套引擎
  会各走一条路，曾致点击与画面不一致）。
- 帧协议：`frame()` 返回 `{svg, label, labelMs, state}`（0.9.0 加的 `labelMs` 是气泡剩余毫秒，
  给原生窗做淡出；无气泡为 0）。节拍只有两个地方会设：宿主 `ensureEngineLoop()` 的 16ms 定时器
  （60fps NDJSON），以及独立进程壳 `render-bridge.cjs` 里的 `setInterval(frame, 16)`。后者现在只是
  一层**薄壳**（引擎、状态映射都在 `engine-core.cjs`，薄壳只做 stdin/stdout 的 JSON 行转接），
  留着是为了 `native-smoke.cjs` 的独立进程回归。
- 图鉴（网页按 `web/grok/tables.js` 的 `GROUPS` 列 **39 张状态卡**；`singing`/`dancing`/`giggle`
  是宿主侧运行期注入的，不进图鉴页）：sidecar `/gallery`，右键菜单直接打开。
- GUI 页面注入默认关；想要页面上也挂一只：`~/.dsh/blob-pet.json` 写 `{"gui": true}`。
- 依赖：本机 Python 3.13 + PySide6（已装）。

## 网页团子（GUI 注入）· 右键团子出设置面板

`~/.dsh/blob-pet.json` 里 `{"gui": true}` 时，GUI 右下角也挂一只；除了拖拽/摸头，**右键团子弹面板**：

| 面板项 | 效果 | 持久化键 |
|---|---|---|
| 大小 | 60–200px，滚轮同效 | `dsh-blob-pet-size` |
| 渐变 | 两个取色器（下端色 → 上端色）+ `⇄` 对调 + 7 组预设（墨/石墨/藏青/苔绿/紫檀/赭石/霞） | `dsh-blob-pet-ink` |
| 眼睛微调 | 眼距 20–40 / 左·右·复位 / 眼大小 60–150% / 眼宽 16–24 / 眼高 40–56 / 眼斜角 ±15°（放大时眼距自动 ×√倍数跟着拉开） | `dsh-blob-pet-eye` |
| 形状 | 18 种身形下拉（团子/卵石/豆子/蛋/方圆/药片/胶囊/圆柱/六边/宝石/晶体/楔子/盾牌/圆顶/拱门/云朵/水滴/叶子），走引擎 `setShape()` 弹簧过渡 | `dsh-blob-pet-shape` |
| 主题渐变 | 关掉就是纯色墨 | `dsh-blob-pet-grad` |
| 跟随鼠标 | 眼睛是否跟着指针 | `dsh-blob-pet-follow` |
| 恢复默认 / 藏起来 | 回到 90px + 默认渐变 + 团子身形 / 隐藏团子 | — |

面板项全部与原生桌面窗共用一份外观文件（见下），面板改完不用重启。

- 面板标题右侧是**版本徽标**（`团子设置 v0.9.3`）：浏览器脚本不会自己热更，改完必须 `Ctrl+Shift+R`，
  徽标就是确认加载到哪一版的锚。
- 面板内所有指针事件都 `stopPropagation`：点滑杆/取色器不会触发团子的摸头或拖拽（早期版本会被
  `setPointerCapture` 抢走指针，滑杆只能点不能拖）。
- 渐变被页面 CSS 压掉的问题已兜住：`_paint` 每帧把内联 `fill: url(#…)` 重写一次。
- **眼睛微调**（0.8.7 起）：走的是 `paintEyes()` 自带的 `tune` 参数（`eyes.js:51-52,86-95`），
  直接缩放/旋转**会动的那双眼睛**，所以调完眨眼、眼形轮换、追踪都还在，面板开合也不切模式。
  引擎侧只有一处补丁：`character.js` 的 `paintEyes({...})` 传 `tune: this.eyeTune,
  manualMix: this.eyeTune ? 1 : 0`。滑杆区间是**逐参数实测**出来的窄区间（眼距 20–40 /
  眼大小 60–150% / 眼宽 16–24 / 眼高 40–56 / 眼斜角 ±15°）：引擎 `Hee = min(Hee0*tuneW*tuneS,
  _ee/pulse)` 里 `_ee` 正比于两眼间距，所以 0.8.9 起**放大眼睛时把眼距按 √倍数一起拉开**
  （1.5 倍眼 → 间距 ×1.22，上限 46），上限跟着抬高，眼睛整体变大而不会退化成细线或被裁；
  0.8.5 那条「常开 `blendCustomEyes` 会冻住动画」的坑也别再踩。
- **外观同步（0.8.8 起）**：面板改任何一项都会 `POST /blob-pet/look` 给宿主，宿主写
  `~/.dsh/blob-pet-look.json` 并立刻 `getEngine().cmd({cmd:'look'})` 套到宿主内引擎
  （`lib/index.js` 的 `/blob-pet/look` 路由）。原生窗和网页团子吃的是**同一个宿主内引擎**，
  所以外形天然一致：大小/身形/墨色、渐变开关、眼睛微调都跟着走（原生窗自己的窗口尺寸仍由滚轮在窗上
  单独调，存在 `blob-pet-view.json`）。引擎重建时会先读一次这份文件，改完重启不会回到默认外形。
  无头测试壳 `tools/render-bridge.cjs` 走的是老办法——每秒比对文件 mtime，变了就发
  `{cmd:'look'}`（只为独立进程回归，不影响运行时链路）。

## 测试

```bash
npm test                      # 一条命令四段：一致性 → 引擎冒烟 → 宿主链路 → 新契约
npm run bench                 # 分状态单帧成本（idle/thinking/searching/writing/celebrate）
npm run native:smoke          # 端到端无头回归（有 PySide6 时跑满五段）
npm run soak                  # 连跑 20 轮回归：每轮 5 段 + 端口/临时目录/配置泄漏检查
npm run endurance             # 150 秒帧泵耐久：连断抖动 + 内存斜率（判泄漏用斜率，不用首尾差）
npm run build:offline         # 离线单文件图鉴
```

`npm test` 拆开看是：

| 脚本 | 查什么 | 需要什么 |
|---|---|---|
| `tools/check-consistency.cjs` | 版本/引擎清单/图鉴脚本顺序/fps 双端一致/无裸写配置 | 纯 node |
| `tools/smoke.cjs` | 引擎冒烟：GROUPS 里 39 个状态 + tricks API | 纯 node（假 DOM） |
| `tools/host-test.cjs` | 宿主链路：假 ctx → GUI 路由 / sidecar / SSE / token 栅栏 | 纯 node |
| `tools/contract-test.cjs` | 0.9.2 契约：压缩/ETag/304、`/frames?fps` 协商、断流停摆、配置原子写、`pending` 上限 | 纯 node |

`tools/native-smoke.cjs` 在装了 PySide6 的机器上跑满五段：`engine-core` 进程内真链路
（事件 → 帧，查 `labelMs`/`state`/`dispose()`）→ `render-bridge` 薄壳的行协议 →
QtSvg 逐状态解析并抽像素（每帧必须画出非空内容）→ 离屏 `PetWindow`（滚轮 `angleDelta`/`pixelDelta`
两条路、点击穿透 mask 的开合）→ `pet-native.py` 的 AST 检查。全程 `QT_QPA_PLATFORM=offscreen`
且 `DSH_HOME` 指向临时目录，不弹窗、不动真实配置。

**没有 PySide6 的机器**（比如只装了 DSH 的干净环境）：前两段照跑，Qt 两段显式 `SKIP` 并说明原因，
退出码 0，所以 `npm test` 在纯 node 机器上永远是绿的。发布前要强约束时设
`BLOB_PET_REQUIRE_NATIVE=1`，此时缺 PySide6 会直接失败。解释器可用 `BLOB_PET_PYTHON` 指定。

### 帧成本与可观测（0.9.2）

`engine.frame()` 的成本跟"当前是什么状态"强相关，只测空闲会把热点摊平（0.9.1 的
`writing` 比 `idle` 慢 14 倍就是这么漏掉的）。所以基准要分状态跑：

```bash
node tools/bench-states.cjs                 # 本机 0.9.2：idle .47 / thinking .52 / searching 1.01 / writing .57 / celebrate 2.97 ms
BENCH_ROOT=/path/to/0.9.1 node tools/bench-states.cjs   # 与旧版本同参对照（0.9.1 writing = 9.69 ms）
```

运行期指标在 sidecar 的 `/state` 里（原生窗与网页团子的端口不同，看 `~/.dsh/blob-pet.json` 的 `port`）：

```json
{ "fps": 25, "framesProduced": 1830, "frameMsAvg": 0.62, "pending": 0,
  "native": { "ok": true, "mode": "spawned", "python": "…pythonw.exe", "pid": 12345 },
  "rssMB": 56.4 }
```

`frameMsAvg` 是最近 64 帧滑窗均值（跳过引擎重建后的前 5 帧），`native` 是原生窗自检结果：
`mode` 为 `spawned | unavailable | disabled | error` 之一，装不上时这里能直接看出原因。

**稳定性**：`npm run soak` 把 `npm test` 那四段连同 `native-smoke` 连跑 20 轮，每轮末探端口是否释放、
`%TEMP%` 与 `~/.dsh` 有没有残留、`blob-pet.json` 哈希有没有被动过；每 5 轮补一次"真 Python 客户端
打真 sidecar"（不用装 PySide6，桩掉即可）。结果落 `.out/soak-<时间戳>.json`。

最近一次（20 轮，修完 soak 自己暴露的 4 个洞之后）：**20/20 全绿**，`writing` 单帧 0.560–0.587 ms，
端口泄漏 0、临时目录增量 0、配置哈希 20 轮前后一致。

`npm run endurance` 跑 150 秒连续出帧 + 823 次连断：帧耗中位数 0.90 ms / p95 1.32 ms，`pending` 恒 0，
`engineId` 全程不变（无误触发热重载），抖动结束后订阅者回到 1。
**判泄漏看"强制 GC 前后的堆"，不要看 RSS**：V8 不把内存还给系统，RSS 47→87→60 MB 是 GC 锯齿；
强制 GC 后堆 11.9 → 11.9 MB，增长 0。

序列化成本（本机实测，Windows / node v24.20.0 / 这台机器，空闲状态下）：
`node tools/render-bridge.cjs --bench` 报 **0.22–0.23 ms/帧**（含 2.7KB SVG 的 JSON 序列化）；
同一台机器上按 8ms 节拍推进（让弹簧/粒子真的在动）时，`engine-core.frame()` 单帧
**平均 0.61 ms、中位 0.58 ms、p95 1.05 ms**。
注意 `--bench` 那个数是空载紧循环：`Date.now()` 几乎不前进、弹簧不动，测的是"没干活"的
序列化成本，别当基线；机器忙的时候这个数会翻倍，两台机器之间也没有可比性。

## 离线单文件版（不装 DSH 也能看）

```bash
node tools/build-offline.cjs                       # -> dist/gallery-offline.html
node tools/build-offline.cjs D:/somewhere/x.html   # 指定输出路径
```

把 `web/gallery.html` 与 `web/grok/` 的 8 个引擎脚本内联成一个自足的 HTML（约 230 KB），
双击即可打开：39 态全部会动，身形/配色/尺寸/深浅、tricks 按钮、自动巡演都在。
没有任何 `<script src>`、`<link>`、`fetch`，断网、U 盘、换机器都能跑，只需要一个支持
`light-dark()` 与 `color-mix()` 的现代 Chromium。`dist/` 不入库（构建产物）。

## 已知边界（收口时盘点）

功能面到此为止，下面这些是**明知道没做**的，不是藏着：

| 边界 | 现状 | 为什么不在这版 |
|---|---|---|
| 4 个状态没接 | `surprised` / `angry` / `curious` / `notifying` 在引擎里存在，但 DSH 没有对应事件可用 | 硬凑触发条件会变成"随机抽风"，不如空着 |
| 图鉴 39 张卡 vs 宿主 42 态 | `singing` / `dancing` / `giggle` 是宿主侧运行期注入的，图鉴页静态加载 `tables.js`，看不到 | 属于动画内容，要单独动 `web/grok/` |
| `BLOB_PET_FRAMES=stream` | 常驻 NDJSON 流已实现，默认仍是每秒短连接 | 真机（PySide6 窗口）没跑够 10 分钟 soak，切默认要等验证 |
| 状态映射两份 | `tools/engine-core.cjs` 与 `web/pet.js` 各一张表，当前逐条一致 | 合并要跨 `node:vm` 沙箱暴露新全局，风险大于收益 |
| 没有 Python + PySide6 | 自动退回网页团子，能力一致但少了"置顶常驻" | 原生窗是可选依赖，不装也得能用 |
| 引擎是 vendored 分支 | 230 KB、带改动的上游代码（见 [NOTICE.md](NOTICE.md)），不做重写 | 回归面太大，且没有收益 |

## 致谢

- **[blessonism/grok-icon-study](https://github.com/blessonism/grok-icon-study)** —— 这只团子的形象引擎、
  也就是 `web/grok/` 下那 8 个模块（几何数据、弹簧、姿态、眼睛、特效、tricks），来自这份
  「Grok Bot 角色复刻（仅供学习参考）」研究仓库。**它提供了全部素材**：25 套眼睛 / 18 种身形 / 11 色板
  的多边形数据、状态表与节奏表、弹簧参数、overlay 与粒子绘制。没有它就没有这只团子——本插件做的只是
  「把它的 42 个状态接到 DSH 的真实活动上」这一层。谢谢作者把逆向出来的东西整理成可读、可拆、
  可复刻的形式，还公开了出来。
- 上游自己的声明一并沿用：角色造型、商标、图标与几何数据归 **xAI / 相应权利人** 所有，
  两个仓库都只作学习参考，**请勿商用、请勿再分发**。本仓库的 MIT 只覆盖自己写的那部分代码
  （`lib/`、`web/pet.js`、`tools/`、`locale/`、`docs/`、`icon.svg`），不覆盖 `web/grok/`。
- 逐文件的对应关系、改动行数与权利边界见 [**NOTICE.md**](NOTICE.md)。

