# R27g · 闪烁与整体性能诊断

## 三行边界记录（2026-11-30）

- 做什么：覆盖主要页面、设置、抽屉与常用交互的性能测量脚手架，以及源码静态诊断；包含开发/生产、亮/暗、壁纸开/关。
- 完成标志：交付测试目录内可运行脚手架、运行命令、证据与待验证清单；真实性能结论等指挥回传原始输出。
- 不做什么：不修改产品代码、不实施优化、不虚构指标。来源：用户 2026-11-30 在会话对 R27a 续–R27g 选择「全部确认」，及本轮整体性能追加要求。

## 支持范围

### 支持

- 上述诊断与测试脚手架；来源：用户选择（2026-11-30 全部确认及扩大范围）。

### 不处理

- 不修改产品代码，不夹带重构、依赖变更；来源：用户选择及常设边界。

### 可接受的异常

- Chromium 不支持或未启用的指标输出 unavailable，不以零代替；来源：默认假定。可选能力缺席保留其他测量；来源：常设边界。

### 兼容范围

- 使用既有 Playwright/Vite，协议与运行时契约不变；来源：常设边界。

### 人工兜底

- 指挥在沙箱外运行开发/生产两套，回传原始报告；合并按项目人工留痕规则；来源：用户选择及常设边界。

## 当前结论与证据等级

本轮没有修改产品代码。以下是源码机制调查与测量工具，**尚无真实页面的耗时、CLS、INP 或收益数值**。指挥回传报告后才按生产基线重排问题清单；开发结果只用于解释开发环境额外成本。R27e 的在途改动已经出现在当前工作树，本文以本轮读取的工作树为准，不能当作 R27e 修复前的基线。

- 已确认的机制：设置中的“插件”页组件类型随父渲染变化；根组件同时消费界面状态和运行状态；部分懒加载没有几何占位；骨架显示后允许立即撤下。
- 待验证的影响：这些机制是否在实际导航、宿主推送或配置更新时触发可见重挂、长任务或短加载态。源码事实不等于实测性能瓶颈。
- 已找到反证：surface 已有按身份与上下文保留的缓存；入口未使用 StrictMode；首帧已有同步主题预涂；头像虽然没有 HTML width/height 属性，但有外层尺寸与 CSS 约束。不能把这些项目直接判为缺陷。

## 脚手架与运行

目录：`packages/topos-app/test/performance/`。复用应用包现有的 Playwright Chromium、Vite、React Babel 管线，不新增依赖。`measure.mjs` 负责启动服务与运行采样；`serve.mjs` 使用真实应用入口与真实宿主；不是 gallery 或静态 mock。生产模式把产物写到 `/private/tmp/topos-r27g-build-*`，通过 preview 访问，独立开发服务只承担发现与换票，避免把开发模块混进生产页面。

在仓库根目录、**沙箱外**顺序运行：

```bash
node packages/topos-app/test/performance/measure.mjs dev
node packages/topos-app/test/performance/measure.mjs prod
```

每条命令自动跑常规构建和独立 profiling 构建；每轮跑亮/暗 × 壁纸开/关，每个入口默认重复 3 次。执行时使用真实界面选择主题和壁纸，正常退出或测量异常时尝试恢复原选择；“开”保留现有壁纸，原本未选壁纸时使用列表第一张。请关闭其他操作同一份外观配置的窗口，避免用户输入与自动化相互覆盖。脚手架不发送消息、不安装技能、不保存自动化、不删除数据；导航打开伙伴时会按原入口准备其主会话。输入用例恢复原草稿，拖动滑块先移开再移回；这两项仍需在报告回传时核对恢复情况。

前置条件：工作区有可打开的任务和伙伴，插件已启用，公开技能来源至少返回一张可打开的卡片。浏览器二进制缺失时运行 `pnpm --filter @topos/app exec playwright install chromium`。服务器使用 `127.0.0.1:5177`，生产模式额外使用 5178；占用时先结束上轮诊断服务。可以与用户现有 5173 服务共存，但应保持宿主版本和数据量一致。`TOPOS_HOME` 可选择既有诊断数据根；不要在不同数据集之间比较开发和生产。

默认报告：

```text
/private/tmp/topos-r27g/dev-baseline/report.json
/private/tmp/topos-r27g/dev-profile/report.json
/private/tmp/topos-r27g/prod-baseline/report.json
/private/tmp/topos-r27g/prod-profile/report.json
```

回传上述四份 JSON、两轮构建日志；如启用了 trace，一并回传 trace。报告保存 HEAD、构建类型、Chromium 版本、主题实值、壁纸条件、逐帧数据、入口错误。当前工作树不是纯净 HEAD，另附 `git status --short` 与本次工作树版本说明，不能仅凭 HEAD 宣称相同产物。`status=unavailable` 表示入口缺失、超时或主题不符；退出码 2 表示存在缺失或页面错误，不等于“性能通过”。壁纸关闭时滑块不存在，标为 `not-applicable`。

### 诊断选项

```bash
# 先输出默认入口计划；可按实际发行版的可访问名称/DOM 标记修订这个临时文件。
node packages/topos-app/test/performance/run.mjs --print-plan > /private/tmp/r27g-plan.json
R27G_PLAN=/private/tmp/r27g-plan.json R27G_REPEATS=1 R27G_PROFILE=0 node packages/topos-app/test/performance/measure.mjs dev

# 单独启用 Chromium timeline，辨别解码、绘制、栅格化和合成成本。
R27G_TRACE=1 R27G_PROFILE=0 R27G_OUT=/private/tmp/topos-r27g-traced node packages/topos-app/test/performance/measure.mjs prod
```

其他参数：`R27G_TIMEOUT`（单入口稳定期限，默认 10000ms）、`R27G_HEADED=1`（可见浏览器）、`R27G_OUT`（结果根目录）、`R27G_PROFILE=0/1`（只跑普通/profiling 一轮）。`run.mjs` 也可用 `R27G_URL` 对已启动的诊断服务采样；模式标签须显式传 `R27G_MODE`，不能据标签推定服务真是对应构建。自定义计划必须保留未覆盖的入口及原因，禁止删除失败项冒充全覆盖。

### 宿主端独立计时

`host-timing.mjs` 是 Node 模块加载钩子，只在内存中包围宿主真实 `dispatchControl` 调用，输出请求开始墙钟、RPC id、方法和执行耗时，不记录参数、响应、令牌。注入点变化会直接报错；不会退回伪造数值。需要 Node 支持 `registerHooks`（本机验证版本 v24.21.0）。例：

```bash
R27G_HOST_TIMINGS=/private/tmp/r27g-host.jsonl NODE_OPTIONS="--import=$PWD/packages/topos-app/test/performance/host-timing.mjs" node packages/topos-app/test/performance/measure.mjs prod
```

**既有常驻宿主不会因 Vite 重启自动带上新加载钩子**。若复用现有宿主，报告可能没有宿主计时；应在指挥选择的独立诊断数据根启动新宿主，或由指挥按现有运维方式重启宿主后采集。脚手架不会擅自终止用户宿主。日志是全进程采样，按 id、method、时间窗口与浏览器 RPC 明细匹配；多个窗口可能复用相同 id，匹配歧义必须保留，不可直接按 id 连接。`report.hostTimings` 收入原始行；浏览器 RTT 独立保留，不能作为宿主时间。日志缺失时应报告 unavailable。

## 指标定义与限制

| 数据              | 采集口径                                                                                                                         | 限制与判读                                                                                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 导航起点          | 点击前启动探针，保留 epoch 毫秒；rAF 的时间用同一 timeOrigin 换算                                                                | 包含 Playwright 定位动作前的少量控制开销，不能当纯 JS 执行时长                                                                                                                                                    |
| 首个有意义内容    | 导航完成标记/目标出现后，首个目标容器具有内容且非零几何的 rAF                                                                    | 自动代理判据，非浏览器标准 FMP；默认容器可能先出现标题。需对关键入口在计划中指定业务内容 target/ready，并结合逐帧原始数据核对；旧内容保留不能算新内容就绪                                                         |
| 稳定              | 目标非零几何、无可见加载态，几何/身份/opacity/transform 与 layout-shift 连续 350ms 无变化                                        | 所有可见 frame 都要就绪；350ms 是判定窗口，不是固定 sleep。持续活动会超时并保留现场                                                                                                                               |
| 帧时间            | 每个 rAF 的 dt、关键几何、容器 WeakMap 身份                                                                                      | rAF 不是实际呈现时间，后台页面/可见窗口抢占也会改变 dt                                                                                                                                                            |
| 布局位移          | `layout-shift` 原始条目、hadRecentInput、标准排除输入后的总和及包含输入的总和                                                    | 报告 `cls` 是操作窗口累计值，未做网页生命周期 CLS session-window 算法；切换诊断主要看 allShiftSum，不能因 hadRecentInput 被排除而判断“无位移”                                                                     |
| 加载态            | 可见 Skeleton/Spin/aria-busy/侧栏占位逐帧计数及连续区间，结束且 <150ms 标闪现                                                    | 目前是聚合区间，两个加载态重叠可能掩盖其中一个的短闪；普通文本状态须通过 target/ready 或 trace 核对。rAF 间瞬态未必被采到                                                                                         |
| 卸载重挂          | MutationObserver 记录关键容器增删、每帧 DOM 身份                                                                                 | 是 DOM 挂载证据，不等于 React effect 次数；保留 wrapper 内子页面重挂通过额外容器选择器观测。正常路由首次挂载与异常重复挂载分开统计                                                                                |
| 整块动画          | 关键容器样式、作用于它或祖先的 Web Animations 关键帧属性                                                                         | 普通子按钮 hover 不当整页闪烁；根容器之外的局部动画需在计划设定目标                                                                                                                                               |
| 长任务 / TBT 近似 | `longtask` 数量，sum(max(duration−50ms, 0))                                                                                      | 操作窗口指标，不是 Lighthouse 首屏 TBT；跨 frame 时间线不要重复累计                                                                                                                                               |
| 输入响应          | Event Timing 的 duration/inputDelay/processing/interactionId，及真实事件到下一 rAF                                               | 事件 duration 是量化值，16ms 以下事件可能不报告；rAF 不是 paint。只能称 INP 近似，不能称正式 INP；hover/拖动常需看 rAF 与 trace                                                                                   |
| React 提交        | 独立构建通过 Babel 为具名 JSX 组件放置 Profiler，onRender 记录 commitTime、actualDuration、baseDuration，按文件+组件取最热 20 项 | 不修改产品文件；普通生产包关闭 Profiler，单独用 react-dom/profiling。嵌套耗时是包含关系，不可相加；同一 commitTime 去重后才是提交轮数。独立 iframe 的预构建资源未走该 Babel 管线时 profiler=null，不能当 0 次提交 |
| 宿主推送          | WebSocket 收到的非 RPC 消息类型/时间，与同窗口提交明细对照                                                                       | 不注入伪造会话事件。3 秒观察无真实推送时，不能得出“没有重渲染风暴”；需在另一个窗口触发真实会话/状态更新后复采                                                                                                     |
| RPC               | WebSocket JSON-RPC 请求/应答 RTT，运行内参数指纹判重；开始/结束重叠关系供瀑布分析                                                | 参数哈希只用于同轮判重；重复可能是合理刷新，串行可能有依赖。传输外的内部 I/O 不在浏览器 RPC 数内                                                                                                                  |
| 资源              | 各 frame Resource Timing 的路径、起点、时长、transferSize、decodedBodySize；生产 `.vite/manifest.json` 与构建输出                | 跨源缺 TAO 或缓存命中时体积可能为 0，不表示无成本；dev 模块体积不可等同压缩后的生产 JS 体积                                                                                                                       |
| 图片 / 壁纸       | 可见图片实际/自然尺寸，亮暗 × 壁纸真实开/关下 dt 与任务差值；trace 中 ImageDecode/Paint/Raster/Composite                         | 没有 width/height 属性不等于 CLS 根因；必须核对 CSS 固定框。仅 rAF 差不能单独归因 blur，需用 trace 对应成本                                                                                                       |

资源加载与 frame 导航保留路径但不保存查询参数。截图未自动采集，逐帧快照为数值和状态数据。主观画面与 Tauri WebKit/原生材质仍需指挥真机复核，Chromium 结果不能替代原生合成性能。

## 静态问题清单（暂按潜在感知影响 × 修复成本排序）

所有指标数值均为**待实测**，预期收益为方向性描述，不承诺毫秒或百分比。以下“修复方向”是各机制被动态验证之后的候选措施，本轮不实施。

| 优先级 / 成本 | 入口与潜在现象                                   | 根因证据                                                                                                                                                                                                      | 验证后可采用的方向 / 预期收益                                                                            | 区分性验证                                                                                                         |
| ------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1 / 低        | 设置 → 插件，推送时列表/焦点重置                 | `AppSettings.tsx:192` 在渲染中创建 component 箭头；`SettingsShell.tsx:244` 以 `<Page>` 作为组件类型。函数身份变化会替换子树；这是 R26a 类模式的另一个入口                                                     | 稳定页面组件类型，变化数据作为 props/context 输入；消除与导航无关的重挂及附带取数                        | 页面打开后制造真实推送，比较同页关键节点 id、移除/增加数和重复 RPC；仅首次进入允许挂载                             |
| 2 / 中        | 流式会话更新时导航、输入与设置响应慢             | `AppWorkspace.tsx:96–97` 两个根 reducer；大量子树从此处创建；`use-root-derivations.ts:84` 每轮执行 titledSessions；`AppProviders.tsx:127`、`AppSettings.tsx:235/255` Provider 内联值                          | 先按 Profiler 热点缩小订阅/派生范围、稳定实际穿透下游的值；减少无关页面和列表的提交                      | 同数据量、同推送速率比较 top20、commitTime 去重计数、输入 Event Timing 与长任务；仅静态发现新对象不足以判“风暴”    |
| 3 / 低        | 初次打开设置短暂无内容；插件页首次出现占位后跳动 | `lazy-overlays.tsx:33` fallback=null；`lazy-routes.tsx:19`、`lazy-surface.tsx:33` 使用 WaitSkeleton；`WaitSkeleton.tsx:11` 可见前只留 wrapper，没有固定占位高度                                               | 对相应壳保留几何尺寸或有证据地预取；降低冷加载视觉中断                                                   | 分开 cold/warm、在网络/CPU 限制下看目标框变化和 FMP 代理，不把普通生产缓存命中当冷加载通过                         |
| 4 / 低        | 请求略超过延迟阈值时骨架短闪                     | `use-wait-indicator.ts` 默认 delay=300ms、minimum=500ms，但 `WaitSkeleton.tsx:11` 与 `use-delayed-surface-feedback.ts:8` 显式传 minimum=0；显示后马上就绪即可短闪                                             | 统一加载反馈策略并区分“结果已就绪”与“反馈最低停留”；已有旧数据时优先保留内容，避免为了凑最低时间挡住结果 | 设置结果分别在 delay 前、delay 后约 50ms、慢请求后返回；只有跨阈值的一组可能闪，记录真实 loading 区间而非文案断言  |
| 5 / 中        | 壁纸开启、视频模式或拖动可见度时掉帧             | `BackgroundMedia.tsx:81` effect 应用背景贡献与 appearance，cleanup 先清贡献再应用；`:100` 动态资源分支 setUrl('') 后 fetch→blob；`wallpaper-surfaces.css:98/101` blur，`ui-material.css` 多处 backdrop-filter | 根据 trace 区分背景重设、解码、资源重取与合成；仅对实际热点稳定依赖或减少合成区域                        | 同壁纸同视口开/关比较 dt 分布；trace 对应 ImageDecode/Paint/Raster/Composite；视频必须另记，浏览器不能替代原生材质 |
| 6 / 中        | 伙伴数量多时侧栏更新拖慢，并间接放大导航等待     | `topos-plugin-companions/src/ui-projection.ts:8–24` 每次 sidebar 调用 roster/read，并为前 100 个伙伴分别 sessionSummary（Promise.all）                                                                        | 在 owner 内按实际更新范围复用摘要或缩小读取集合；减少快照更新时 I/O 放大                                 | 固定 1/20/100 个伙伴比较宿主 dispatch 耗时与 CPU/I/O；浏览器只看到一次 sidebar RPC，不能据此排除内部放大           |
| 7 / 低        | 技能详情选中数据更新时潜在重新请求/滚动复位      | `HubCatalog.tsx:326` 详情 key=JSON.stringify(selected)，身份包含整个选中对象而非仅实体键；只有 setSelected 得到不同数据时才触发，当前路径尚未证明频繁更新                                                     | 若更新同实体对象确实导致重挂，改用稳定实体标识并显式传版本数据                                           | 详情打开后刷新目录/版本信息，比较节点身份、重复 RPC；重新选择另一个实体的重挂是预期行为                            |

### 排查覆盖与反证

- `transition: all` / `transition-property: all`：扫描产品 `packages/**/src` 的 CSS/SCSS 声明没有命中；残留命中在第三方演示资产模板，不属于当前桌面页面。注释里提到 all 不算有效声明；antd 自带样式和运行时注入必须靠 computed style/trace 继续核对，不能宣称全产品无 all。
- render 内定义组件：上表设置“插件”页为明确链路；`storage-settings-pages.tsx` 中 StoragePage 已用 memo 隔离 port 身份，不能重复报告 R26a 未修；同文件任务整理页仍内联，但依赖变化频率未确认，暂不升级。
- 数据相关 key：详情的整个 selected 对象 key 已列；WorkspaceHeader 的 sessionId、surface 的 identity/digest/context、panel generation 和 retry attempt 各有作用域/重试语义，不因“key 会变”直接判错。
- 空态先于数据：`SkillCatalogPage.tsx:45/91` 区分 response 与 loading，`HubCatalog.tsx:219` 只有 !loading 才给空态，伙伴列表初始 loading=true；未找到这些入口“无条件先空态”的直接证据。辅助模型依赖 port.models 的就绪顺序仍需通过回传逐帧核对。
- Suspense/骨架几何：已列冷加载风险，现有延迟反馈不能保证占位尺寸，也不等于必然发生 CLS。
- 图片/图标：IdentityAvatar 外层受 size 属性控制，图片 CSS width/height=100%；SkillCatalogIcon 的 img 缺 HTML 尺寸属性，但须查实际外框，不单独判 CLS。脚手架记录尺寸并与位移时间线对齐。
- 主题/壁纸首帧：`public/first-paint.js` 在样式前同步设置 dataset.scheme/theme 与 colorScheme，已有预涂。仍需核对 localStorage 缓存、宿主 appearance 到达后的首帧色值变化，不能建议再造第二套首帧主题来源。
- surface 缓存：`surface-retention.tsx`、`lazy-surface.tsx` 已实现首次激活后保留；不能建议笼统“加入 surface 缓存”。`PluginPanelLayer.tsx:130/135` 的 destroyOnHidden 与 generation 表明面板关闭重开可能重新初始化，是不同生命周期；需从导航重复进入和面板重开分别取证。
- StrictMode：`src/main.tsx` createRoot.render 未包 StrictMode，没有“StrictMode 双渲染导致当前问题”的源码依据。开发模式仍有 JSX 转换、HMR、依赖预构建与未压缩模块成本；对照生产后再归因。

## 回传后的排序与长期回归

收到四份报告后，按每个入口/主题/壁纸分层，列样本数、缺失数、首次访问值、重复访问 p50/p95、最大值；默认每个条件 3 次只适合诊断，不能用三个样本的 p95 宣称稳定 SLA。常规生产构建决定可感知瓶颈排序，profile 构建只决定渲染优化方向，开发构建单列增量差。排序先看影响频率与受影响入口数量，再看阻塞/空白严重程度和可验证修复成本。没有真实推送的窗口不参与渲染风暴结论。

回传后填写的最终行格式：入口 → 样本/构建/条件 → meaningfulMs / stableMs / allShiftSum / loading flashes / longtasks / TBT 近似 / 输入延迟 → rootId 与 Profiler/RPC/trace 证据 → 已确认根因 → 修复成本 → 预期收益 → 复测差值。目前这些数值全部留空，不能按猜测填写。

建议固化的回归场景及**拟议预算（不是已测基线）**：

| 回归场景                | 拟议门槛                                                                             | 建立真实基线的方法                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| 已缓存页面/设置栏目切换 | 同容器无非预期重挂、无 <150ms 加载态闪现；固定数据/机器下 p95 相对基线增长不超过 20% | 每条件至少 30 次，先排除首次加载与控制开销；内容替换/路由身份变更的合法挂载独立列出 |
| 首次懒加载              | 无无尺寸占位造成的大块位移；生产稳定时间取实测 p95 +20% 作为初始预算                 | 使用新浏览器 context 与固定缓存策略，首次访问与 reload 分开                         |
| 打字/抽屉/Tab/展开      | INP 近似预算 200ms；rAF 延迟与事件分位数同步报告，不能只看均值                       | 固定事件数量；原生画面另验；不支持 Event Timing 时不能放行成 0ms                    |
| 宿主推送时输入          | 不因一次无关推送重挂当前页；提交轮数/actualDuration 相对基线不增 20%                 | 定速真实推送，Profiler 单独计数；变异制造根部重渲或断开 memo，确保用例能红          |
| 重进 surface            | 同 identity/context/digest 导航回来不重新导航 iframe、不额外初始化                   | 首次进入、返回、设置关闭重开、面板关闭重开分别建预期；重试/更新摘要不套同一门槛     |
| RPC 与数据保留          | 无无依据重复请求；加载新数据期间不先出空态                                           | 固定响应次序与快/慢边界，记录调用方法与参数指纹，串行依赖须能解释                   |
| 壁纸成本                | 同条件 rAF p95 / 长任务相对关闭基线建立预算，先记录事实再决定门槛                    | 固定媒体、分辨率、亮暗、静态/视频；trace 确认合成热点后再给绝对预算                 |

治理方向：沿用现有 wait-indicator 与 surface 保留层；补齐调用侧的反馈语义和几何契约；只对白名单属性过渡；保留旧数据直到新数据对应的作用域就绪；页面类型、资源端口与 Provider 的身份由实际依赖决定；对真实热点建立回归而非全局无差别 memo。任何治理建议都要经生产实测验证后另立实施切片。

## 本轮验证回执

- 自检命令：`node --test packages/topos-app/test/performance/self-check.test.mjs`。覆盖短加载、容器替换、hadRecentInput 排除、TBT 近似、指标不可用、RPC 边界、真实 Babel→Vite JSX 编译、宿主注入点变化拒绝采样。
- 入口计划导出：`node packages/topos-app/test/performance/run.mjs --print-plan`，可在不启动浏览器的情况下检查覆盖清单。
- 静态检查：对本目录所有 `.mjs` 运行 ESLint 与 Prettier；最终回执以实际命令输出为准。
- 真实浏览器、开发/生产构建和宿主联调：按用户分工由指挥在沙箱外运行，本轮未宣称通过。独立 iframe 的 React 提交明细可能不可得，原生合成与正式 INP 仍需要专门工具证据。
