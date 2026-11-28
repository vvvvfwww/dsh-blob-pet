# 致谢与素材来源（NOTICE）

本项目的**形象引擎不是原创**：它来自下面这份研究复刻，并在此之上做了扩展。
写在这里是为了让来源、改动与权利边界一眼可查——不是一句礼貌话。

## blessonism/grok-icon-study

| | |
|---|---|
| 仓库 | <https://github.com/blessonism/grok-icon-study> |
| 作者 | blessonism（<https://github.com/blessonism>） |
| 内容 | 对 **Grok Bot.app v0.18.0** 登录页角色的学习复刻：拆开的引擎（character / pose / tricks / eyes / fx / math / tables）、几何数据（25 套眼睛 / 18 种身形 / 11 色板）、静态 blob SVG，以及从主包里抽出的参考片段 |
| 给了本项目什么 | `web/grok/` 下 8 个模块的**全部素材与源码**：状态表、弹簧参数、姿态曲线、眼睛几何、overlay 与粒子绘制、25 套眼睛与 18 种身形的多边形数据 |

没有这份素材，就没有这只团子。感谢作者把逆向出来的东西整理成可读、可拆、可复刻的形式并公开出来——
这比"一个能跑的黑盒"有用得多。

## 本仓库对它的改动

`web/grok/` 不是逐字节拷贝，是带改动的分支。按忽略行尾 CR 的 `diff -wB` 统计：

| 本仓库 `web/grok/` | 上游对应 | 相对上游 |
|---|---|---|
| `geometry-data.js` | `replica/geometry-data.js` | 1 行（表头） |
| `math.js` | `replica/src/math.js` | 未改 |
| `tricks.js` | `replica/src/tricks.js` | 未改 |
| `tables.js` | `replica/src/tables.js` | +1 行（`manualMix` 手动混合） |
| `fx.js` | `replica/src/fx.js` | +11 / −2 |
| `pose.js` | `replica/src/pose.js` | +31 / −2 |
| `eyes.js` | `replica/src/eyes.js` | +239 / −11（`tune` 眼睛微调） |
| `character.js` | `replica/src/character.js` | +747 / −95（`keepBody`、逐状态注视、pencil overlay 缓存等） |

另有 `tools/engine-core.cjs` 的**运行期注入**（`singing` / `dancing` / `giggle` 三个状态、
两条 overlay 映射），不改 `web/grok/*.js` 源码。

## 权利与许可

- **上游自己的声明**（摘自其 README）：仓库仅供学习参考；所有角色造型、商标、图标、几何数据
  及从应用包中提取的内容，均归 **xAI / 相应权利人** 所有；**请勿商用、请勿再分发**，
  也不要把这些内容当作自己的商标或原创素材发布。
- 本项目沿用同一立场：`web/grok/` 与图鉴页里呈现的角色形象**仅作技术学习与个人使用**，
  不得商用，不得再分发。
- 根目录 [LICENSE](LICENSE)（MIT）只覆盖**本项目自己写的代码**：`lib/`、`web/pet.js`、
  `tools/`（含 `engine-core.cjs` 的运行期注入部分）、`locale/`、`docs/`、`icon.svg` 等。
  它**不覆盖** `web/grok/` 里来自上游的引擎与几何数据，也不覆盖上游所称的第三方权利。
- 若权利人认为本仓库的使用方式不当，请开 issue，相关文件会被立即移除。

## 其它

- DSH（DeepSeek Harness）与 Node.js 是运行时依赖，本项目不打包、不修改它们。
- 也要谢谢 DSH 的插件宿主与 `insert` bundle 机制：团子因此能挂在宿主进程里跑，
  而不是另起一套引擎、再跟宿主对不上状态。
