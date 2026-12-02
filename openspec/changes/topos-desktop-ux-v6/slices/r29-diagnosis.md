# R29a 六项桌面问题诊断

日期：2026-11-30。源码基线：`4079c335b386dda43893847cdaa68bf9edc39101`（当前工作区 HEAD，R28 汇入后）。输入为用户原话与指挥对截图的文字描述，未取得原截图像素、真机日志或真机 DOM。本轮不改产品代码、不提交。已按 systematic-debugging 调查并以 verification-before-completion 核对运行结果；边界见仓库根 `specs/r29/boundary.md`，已执行 `boundary confirm`。

本报告把代码缺陷、可重复机制和真机唯一根因分开。第 3、5 项的渲染分支、第 4 项导航断点及失败状态不恢复、第 6 项空入口机制已复现；第 1 项整列约 14px 位移、第 2 项真机最终合成瑕疵、第 4 项首次 control 调用失败的原始原因仍需沙箱外证据。不能据此声称六项均已定位唯一真机根因。

## 1. 点击后会话列表横移、时间截断

**现象**：工作区下会话行选中/悬停后动作显现，整列向左约 14px，右侧时间截断。

**根因调查结果**：已确认时间显隐策略不符合本轮“时间与操作不互挤”的要求；尚未证实约 14px 整列位移的唯一根因。不能把按钮出现直接解释成新增 32px 布局宽度：当前代码的动作是绝对定位，始终在 DOM；只改变 opacity/pointer-events。`data-current` 仅改变底色和文字色，没有切换列宽。也未找到“选中时 padding 减少 14px”的分支。

**证据**：

- `packages/topos-app/src/features/conversation/ui/SidebarSessionRow.tsx:36`：hoverRow 中常驻 SessionButton 和可选动作；工作区入口 `app/shell/SidebarWorkspaceGroups.tsx:169` 复用该行。
- `src/shared/ui/sidebar.module.css:425–475`：hoverRow 为 flex、`overflow:hidden`；rowAction 为 `position:absolute;right:0;width:32px`；悬停/focus-within 令 rowTime `opacity:0`，不是删除布局槽。
- 同文件 row 为 width:100%、padding-inline:10px，statusSlot 固定 13px，sourceSlot 固定 18px，rowLabel 可收缩；`.scroll` 只显式设置 overflow-y:auto，没有显式关闭横轴溢出，按溢出计算规则横轴可能成为 auto。隐藏溢出的 hoverRow 自身也可能被焦点滚动。
- 共享 `packages/topos-ui/src/shared/theme/button-geometry.css` 已限制交互前后边框及 transition；不能未经计算样式核实就归罪 antd 默认全属性过渡。
- 沙箱执行 `sidebar-geometry.test.tsx` 1 条通过，说明其覆盖的盒模型字段恒定；它不是布局引擎，不能证明 scrollWidth、焦点自动滚动或 WebKit 几何恒定。
- 浏览器 containment 套件在启动 Vite 阶段报 `listen EPERM 127.0.0.1:5173`，5 条均未执行，未取得真实几何。

**几何判据（必须实测）**：选中前后同时记录每层 scrollLeft、clientWidth、scrollWidth、offsetWidth 与行/图标/文字/时间的 rect。若各行 x 同减 14、祖先 rect 不变且某祖先 scrollLeft 增 14，才可判为焦点引发横向滚动；若 clientWidth 减少且 offsetWidth-clientWidth 增约 14，才支持滚动条占位；若只有选中行宽度/列坐标改变，才追该行布局。`offsetWidth-clientWidth` 包含边框，须扣边框宽度。把“14 接近系统滚动条宽度”当结论没有判别力。

**建议修法（待上述证据后实施）**：owner 是 `sidebar.module.css` 与 `SidebarSessionRow.tsx`。若证实横向溢出，修实际撑宽元素的尺寸/收缩约束，确保所有可滚祖先 scrollWidth≤clientWidth；不能只裁掉溢出充作修复。动作及时间采用稳定列，不在 hover/focus 改列宽或让时间消失。不要未经证实调整状态槽宽度或添加随机负 margin。

**验收**：见下方沙箱外几何采样；鼠标悬停、点击、Tab 聚焦、选中切换四态所有行 x 和宽度差≤0.5 CSS px，scrollLeft=0、scrollWidth≤clientWidth；长标题/长时间/窄侧栏/大量行覆盖，时间不被动作遮住。

## 2. 伙伴身份标头像没有铺满、浅边与毛刺

**现象**：胶囊左侧圆形头像边缘露浅底，亮暗及高 DPI 均需清晰。

**根因与排除**：R28 改的 ProductAvatar 不是伙伴胶囊实际入口。伙伴身份走独立 PNG，经共享 IdentityAvatar 统一放大裁切；输入资产本身带透明外边与浅色装饰框。当前 scale(1.4) 已能盖住圆周的透明区，因此“透明像素必然在当前胶囊露底”这一假设被采样否定；残留浅边可来自资产内部浅色像素。真机是否加载当前 CSS、是否有别的覆盖及实际抗锯齿毛刺未实测，不能直接断定有两层 CSS border。

**证据**：

- 胶囊真实入口 `packages/topos-app/src/app/composition/SessionIdentityHeader.tsx:34`：IdentityAvatar(size=24)，数据来自 `identity.avatar`，没有调用 ProductAvatar。
- `packages/topos-plugin-companions/src/session-identity.ts`、`avatar-image.ts`、`surface/avatar-presets.ts`：默认/预设都引用插件的 `assets/meyli-avatar-128.png`。
- `packages/topos-app/src/shared/ui/ProductAvatar.tsx` 的 `meyli-app-icon-128.png` 只用于自身调用处（转录默认品牌身份），不能覆盖上述数据来源。
- `packages/topos-ui/src/shared/ui/identity-avatar.module.css`：圆框 overflow:hidden、background:transparent、无 border；img 宽高100%、object-fit:cover、transform:scale(1.4)。不是 contain 留白。
- Pillow 读取两张 128×128 PNG：alpha bbox 都为 `(9,9,119,119)`；伙伴资产 SHA-256 为 `f331c34a53f19dd638f3ec21c9c35c7b6acd9426e06090bf394aa52876f55170`，app 资产为 `18eaab8145de877aa0fd44486334df96c8cf4c39a03cd74459d1d3c8696c3b1b`，并非逐字节相同。
- 圆周360点最近像素采样：伙伴资产 scale=1 有248点 alpha<255，scale=1.4 为0点；scale=1.4 仍有11点为不透明浅色（R>225、G>215、B>190）。这是资产像素证据，不是浏览器重采样结果。肉眼查看原资产可见浅色圆角方框。

**建议修法（文件）**：在伙伴资产 owner 修正确资源/裁切内容，不只改 ProductAvatar；由 `session-identity.ts` 与 `avatar-image.ts` 统一引用适合圆形头像的无装饰边资源。核对正常自定义头像后再决定共享 IdentityAvatar 是否应移除全局1.4缩放；它会裁掉所有用户头像的外圈，不能为一个内置资产盲目增加倍率。最终 crop 和是否替换高分辨率源图由初稿明确。

**验收**：真机核对胶囊 img 的 naturalWidth、src 字节摘要、computed transform、父框 border/background；DPR=1/2/3 与亮暗主题、暗壁纸下检查完整圆周。资产外围装饰框不进入圆内；自定义人像不因共享修法过裁。当前证据不承诺高 DPI 毛刺已复现。

## 3. 普通会话不要图标

**现象**：普通会话前也显示聊天气泡。

**根因**：`SidebarSessionRow.tsx:98` 不问普通会话是否有来源：pinned 时使用 presentation.icon，其余一律 MessageSquare，并始终渲染18px sourceSlot。该默认分支本身即原因，无需依赖宿主故障。

**证据**：附录最小复现：普通 idle 会话有 SVG；增加 summon 后仍没有来源 img；pinned 且有内嵌图像时才有 img。`.statusSlot` 是另一个13px的状态槽，不应把“去普通来源图标”误作删除状态反馈。

**建议修法**：`SidebarSessionRow.tsx` 与 `sidebar.module.css` 条件化来源槽；普通行不保留空18px来源占位。初稿明确普通行文字、外部来源图标与状态轨道如何对齐；仍需状态时保持稳定轨道，点击不能插拔槽位。保留外部通道与外部执行者来源图标。

**验收**：普通/外部通道/外部执行任务、idle/running/needs-input/error、选中/悬停组合；普通行无聊天来源图标，普通标题同列且不留幽灵来源槽；状态语义仍可读。

## 4. 设置显示可用，对话读不到配置；按钮无响应

### 两条真实入口和宿主接线

| 阶段     | 设置卡片                                                                                                                             | 对话授权条                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| 界面入口 | `surface/embedded.tsx` → `RuntimesPage` → `createExternalAgentPort(client).list()`                                                   | `surface/entries/grant.tsx` → GrantBand effect                                   |
| 调用     | `surface/data/port.ts:133` 的 `client.callControl('external-agent.list',{})`                                                         | 相同方法、相同空参数；不读工作区路径、不检查所选档案                             |
| 平台传输 | 嵌入客户端 → performRequest → HostBridge                                                                                             | iframe client → MessagePort → bindSurfacePort → performRequest → 同一 HostBridge |
| wire     | `plugin.call`，带 owner、method、params、surfaceSession                                                                              | 同 wire；另有 iframe 会话租约/可见性/通道约束                                    |
| 宿主     | `topos-host/src/control.ts:134` → `callPluginControl` → 验证界面会话/声明/激活代 → registry 的 control                               | 同一路由与注册表                                                                 |
| 数据     | `external-agent/src/control.ts` → `readExternalConfig(context.runtime.docs)` → system config 的 `extensions['topos.external-agent']` | 同源，同一用户进程 DocStore；无工作区覆盖                                        |

`plugin.ts:126` 实际注册 externalAgentControl，`plugin-call-rpc.ts:203` 经 `createPluginPlatformContext` 构造上下文；`plugin-platform-context.ts` 明确交 `runtime:host.process` 和 userId。配置读取并非悬空方法，也没有发现桌面宿主完全漏接 runtime 的代码证据。

桌面壳不提供名叫 external-agent.list 的 Tauri 命令：`platform/host/host-endpoint.ts` 经 `host_port`/`mint_ticket` 获取端口与票据，HostBridge 用 WebSocket `/control` 发领域 RPC；Rust `src-tauri/src/lib.rs`/`daemon.rs` 启动或连接桌面宿主与插件目录。修改不存在的 Tauri 运行时配置命令不能修该链路。开发版仍须核实运行的守护进程、插件目录/摘要是否与当前源码一致。

### (a) 数据为何不一致

**已证实的原因**：不一致的是读取生命周期与错误状态，不是两份配置。

1. 设置里的“可用”来自持久化 `checks`（带 checkedAt）或刚完成的 profile-check 查询，它说明程序探测/历史执行的观测；不等于当前 iframe 配置读取成功，也不等于执行权限已授权。
2. GrantBand 挂载时只读一次 list，任何 rejection 都被 `.catch(()=>setStatus('failed'))` 压成同一句“读不到配置”。不保存 error、不分断连/租约/隐藏/后台方法错误、不提供重试；同一 client 后续恢复也不触发 effect 重读。
3. `use-surface-session.ts` 设计上保留身份稳定的转发桥，重连不必重新挂载；`plugin-surface-activity.ts` 会拒绝隐藏期或跨可见性代次结果。因此“一次临时失败→永久 problem，而另开的设置页成功”是可达机制。附录通过注入一次 rejection 后恢复同一客户端，确认 list 调用仍只有1次。
4. iframe 的 `plugin-surface-port.ts` 还会把 perform 异常压成通用 `PLUGIN_SURFACE_REQUEST_FAILED`。错误在承载层与授权行两次丢失，原始真机失败原因无法仅从用户那段提示反推。

**未证实部分**：用户这次首次调用究竟被 SurfaceNotVisibleError、过期/失效 surfaceSession、连接错误、旧插件代或配置异常拒绝，当前无原始日志；不能声称已经证实其中一种。设置可用也不能排除早先瞬时失败。

**是否因为没点“授权运行”**：不是读取失败的原因。list 只读 DocStore，不启动进程、不查 process grant。`surface/data/port.ts` 分别请求 `external-profile-check` 与 `external-task-runtime`（run 还包括 git）；`node/task-process-control.ts:108` 在真正启动阶段识别 grant-missing-or-revoked，才报授权运行提示。两类权限不能合并或自动放行。

### (b) 按钮为何无响应

**已证实根因**：页面已由 route 迁到 settings/plugin，但会话层的导航目录没迁。

- `package.json` declares.surfaces 中 `agent-runtimes` 是 settings、settingsPlacement=plugin。
- GrantBand 的 onConfigure → `openOwnRoute(client,'agent-runtimes')`。
- 会话内 `PluginSurfaceHost` 默认取 `PluginPanelLayer.tsx:50` 的 ownRoutesOf，只收 activeCatalogSurfaces(catalog,'route')；该 settings 目标不存在。
- `openOwnRoute` 查不到 handle 时返回 undefined；catch 也丢弃异常，所以点击不派发 navigation.open、无反馈。
- 设置层 `use-surface-navigation.ts` 会合入 `pluginConfigTargets`，能得到该目标。附录使用真实声明经 pluginCatalogRowsOf 转换，确认旧会话目录缺目标、设置目录有目标、点击只发一次 navigation.targets。

**建议修法**：平台会话导航补接公开设置句柄及 `open-plugin-config`，保持 owner 范围，复用 `plugin-config.ts`，不恢复已退役 route、不写死插件名。文件：`PluginPanelLayer.tsx`、上游 `PluginFeedback.tsx`/AppWorkspace 的导航装配、`plugin-surface-platform.ts`。插件侧 `grant.tsx` 保存可诊断错误、在恢复/重试/收件人切换适当重读，并解析选中档案；`ExternalGrantRow.tsx` 区分配置读失败与确需运行授权，按钮失败要有反馈。首次失败的源头须先按下方断点确认后针对修复，不能先加无限重试掩盖。

**验收**：配置已启用且运行授权存在时从 @真实入口派发；未授权时明确指导“授权运行”，设置按钮落到对应卡片；拒绝授权不执行；断连后恢复/隐藏再显示能够重新读取；两个用户及工作区互不串配置/任务；单独的“可用”缓存不作为派发成功证据。

## 5. 外部执行任务显示对应图标

**根因**：有通用会话展示/资源机制，但外部插件没有提供会话 icon，行组件也只在 pinned 时消费 icon。标题中的 @提及不是可靠执行归属，当前平台未从它恢复运行时。

**证据与数据流**：

- `PluginSessionPresentation`（`topos-plugin-contract/src/types.ts:423`）已有 icon/title/pinned；`topos-plugin-node-api` 有 sessionProjectionContribution。
- `topos-host/src/session-list.ts` → `withPluginSessionPresentation` → `materializePluginSessionPresentation`，再进 UiSession.presentation。框架机制已存在，不必新增平台运行时品牌表。
- 外部插件 `plugin.ts:100` 已注册 session-projection；但 `node/session-input/index.ts:168` 的 externalSessionProjection 只返回 hidden/reusable，不返回 icon。绑定事实在插件 `session-binding.ts`，含用户/工作区/会话作用域；运行时档案 provider 在插件配置和 task.profile 内。
- 插件清单已有 declares.brandIcons（含内嵌资源），界面 `surface/shared/provider-brand-icons.ts` 使用本插件资源；平台已有 BrandIcon 机制用于发言者 product。侧栏 ProviderIcon 只接受安全内嵌图片，已具备渲染能力。
- 普通会话 @直接派发可能未建立固定 binding，需要以 owner 会话的实际 task 执行事实解析，不能仅处理固定引擎绑定；`@`可修改/失败，预览文案不能充作事实来源。
- 附录证明：只增加 summon 的会话仍没有 img；只有 pinned+icon 进入图像分支。TaskSidebar 的 attention fallback 还可能只有 ref/title，必须通过真实清单/投影拿到显示字段。

**建议修法**：外部插件在 externalSessionProjection 基于绑定或实际执行任务提供对应资源（manifest/owner资源保持一处事实来源），平台 SidebarSessionRow 以 icon 是否存在消费，取消 pinned 对来源图标的错误门槛；不把外部任务设成 pinned 来绕过门槛，以免改变列表排序/其他语义。多执行者或混合任务的显示优先级需初稿记录，至少不把单一实际外部执行者退回普通聊天图标。不按具体 Agent 名称分支。

**验收**：固定引擎与 @直接派发、重启后清单、任务收件箱和工作区分组、外部通道回归；资源卸载/缺失有通用降级；改档案显示名不改变品牌匹配，不跨用户/工作区读取他人任务。

## 6. 外部 Agent 处理记录只有空竖线

**根因**：已复现“无真实过程也有入口”与“脚注读失败返回空”。尚无证据表明所有工具事件都在适配器丢失。

**真实事件链**：

1. `providers/claude.ts` 解析 stream_event：text_delta→text，其余流事件→observation；完整 assistant 中非text块（tool_use/thinking等）也发 observation；user 工具结果走 observation；另有 session/error/terminal 与聚合 thinking_tokens。不是只上报最终回答。
2. `presentation.ts`：content_block_start→tool.pending；参数增量按1KiB播 pending；完整 tool_use→tool.started；user.tool_result→tool.progress/tool.finished；思考内容由 providerThought 识别。非过程 observation 不应补造步骤。
3. `live-presentation.ts` 将 observation 送投影器，经 `node/session-presentation.ts` presenter 的 both/live 写入/推送。`plugin-lifecycle.ts:286` 实际调用 withSessionPresentation。固定引擎另有 `node/session-input/bound-session.ts` 的实时 providerFrames 路径；会话 @派发由 live-presentation 负责，不能把 conversation.observe 对 provider event 的提前 return 误判成全部丢失。
4. 平台 transcript-model 将 tool/thinking 帧转 GuiRow；transcript-turns 按 runId 继承 speaker；成功轮次 AppTranscript 的 completedProcessRowsOf 收入 think/tool、部分notice，以及所有非activity的插件view。
5. 问题出在第4步的收集判据与脚注语义：`live-presentation.ts:68` 每轮 input 就记录 externalTurnFooterEvent；`conversation-message.ts:19` 的这张 view 是用量脚注实例，并非执行步骤，但被算入 processRows，长度1便产生“处理记录”。
6. `surface/entries/turn.tsx` 的 TurnFooters 依赖 workspace.current 和任务 inspect；缺 workspace 时不建port，inspect失败时 catch返回undefined，缺task就返回null。折叠区仍保留 `turn-process-summary.module.css` 的 border-left，于是可只剩竖线。这个空白不要求先丢失工具事件。

**判别复现**：附录用生产投影与真实 TranscriptPane：仅空外部起始消息+脚注+成功回答，无工具/思考，仍出现 data-process-count=1；独立脚注 inspect失败后子节点0。相反，注入一次 Bash tool_use/tool_result，生产投影发 started/progress/finished，GuiRow保留一个工具行及输出，展开处理记录存在内容。这反证“该平台链路无条件吞所有工具事件”。工具输出有自己的折叠，未展开工具卡时 DOM文字不含输出不等于输出丢失。

**真机待分层核对**：若用户确实执行过工具，需比对脱敏 task journal 的 provider observation、持久呈现 AgentEvent、转录 GuiRow 的 kind/runId/callId 与当前块；若journal没有工具则不造记录，journal有而投影无才修adapter/投影，投影有而当前块无才修关联/过滤。不能把恢复用丢失的实时 pending 与完整工具事实混为一谈。

**建议修法**：`AppTranscript.tsx` 的过程判定与脚注描述契约分清“过程”与“用量脚注”，无过程时不出现入口；通用判定不能按某插件id硬排除。外部插件 `conversation-message.ts` 提供正确展示位置/语义，`entries/turn.tsx` 对缺上下文/读取失败给出可恢复状态，不静默空白。若需契约扩展，遵循协议增量约束。针对实测事件缺口再修改 `providers/claude.ts`/`presentation.ts` 或恢复接线，本轮没有证据授权宣称这几层已坏。

**验收**：纯文本成功回答无入口；真实工具与思考按实际上报显示，嵌套展开可见参数/输出；无usage不伪造步骤；任务读取失败不留空线；失败/取消不标成功；重启回放和实时内容一致，工具不跨轮次或串发言者。

## 沙箱内运行回执与沙箱外步骤

已运行：

- 附录临时诊断套件：7条通过（1文件，最终运行102ms，退出码0）。临时文件执行后移除，完整源码保留附录以便复跑；不作为产品回归测试合入。
- `pnpm --filter @topos/app exec vitest run test/app/shell/sidebar-geometry.test.tsx test/features/conversation/model/transcript-speech-order.test.ts`：2文件、7条通过。
- `pnpm --filter @topos/plugin-external-agent exec vitest run test/adapters.test.ts test/node/profile-check-control.test.ts test/node/task-process-control.test.ts test/observation.test.ts`：3文件15条通过；profile-check-control 收集失败（工作区 `@topos/plugin-contract` dist 入口未构建），不是探测行为用例通过。没有为绕过此问题改配置/依赖。
- `pnpm --filter @topos/app exec vitest run --config vitest.browser.config.ts test/app/shell/sidebar-containment.browser.test.ts`：服务监听 EPERM，套件失败，5条未执行。

指挥在沙箱外仓库根运行（浏览器结果仍不能替代 WebKit 真机）：

```sh
pnpm --filter @topos/app exec vitest run --config vitest.browser.config.ts test/app/shell/sidebar-containment.browser.test.ts
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop dev
```

在开发版 Web Inspector 主文档执行以下几何采样器，然后依次调用 `r29Measure('before')`、手动悬停再采样、点击后采样、Tab聚焦后采样。只输出尺寸和节点类型，不输出标题、路径或用户内容。不要用脚本.click 代替真实点击（它不保证相同聚焦行为）。

```js
window.r29Measure = (state) => {
  const rows = [...document.querySelectorAll('[data-session]')];
  const box = (el) => {
    const r = el.getBoundingClientRect(),
      s = getComputedStyle(el);
    return {
      tag: el.tagName,
      x: r.x,
      w: r.width,
      client: el.clientWidth,
      scroll: el.scrollWidth,
      left: el.scrollLeft,
      offset: el.offsetWidth,
      overflowX: s.overflowX,
      padding: s.paddingInline,
      gap: s.columnGap,
      borders: [s.borderLeftWidth, s.borderRightWidth],
    };
  };
  const parents = new Set();
  rows.forEach((row) => {
    for (let p = row.parentElement; p; p = p.parentElement) parents.add(p);
  });
  console.log(
    JSON.stringify({
      state,
      dpr: devicePixelRatio,
      rows: rows.map((row) => ({ row: box(row), children: [...row.children].map(box) })),
      ancestors: [...parents].map(box),
    }),
  );
};
```

第4项首个失败取证：在 DevTools Sources 对 `GrantBand` 的 catch、`performRequest` 的 control.call 分支、`bindSurfacePort` 的 rejection、`createSurfaceActivity` 的 assertCurrent 设置断点；开启“遇到已捕获异常暂停”。在同一轮点击 @与设置按钮，记录异常类型/稳定code、capability、surfaceId、是否在可见期及宿主请求是否到达。不复制 surfaceSession、票据、原始 params、用户路径或完整错误对象到交付文档。若没有宿主请求，先查可见性/通道；若请求到了，再查 registry 激活代、surface租约验证与 docs读取；若请求成功而授权条仍failed，核对是否为旧effect状态。导航断点应观察 targets 缺 agent-runtimes，而设置目录存在它。

第6项取证只记录事件类型、测试run/call关联与计数：用测试任务让外部运行时执行一个真实工具，再将 journal→投影→GuiRow逐层对照。若需落日志，先移除命令正文、路径、用户名、结果正文与密钥；不要把真实主目录替换前的日志贴回本报告。

## 附录：可复跑的最小诊断套件

以下为诊断实验，不是正式回归测试；用例只用测试数据。仓库根执行下列提取命令，跑后删除临时文件（不提交）。

````sh
python3 - <<'PY'
from pathlib import Path
s=Path('openspec/changes/topos-desktop-ux-v6/slices/r29-diagnosis.md').read_text()
code=s.split('<!-- r29-repro:start -->\n```tsx\n',1)[1].split('\n```',1)[0]
Path('packages/topos-app/test/r29-diagnosis.temp.test.tsx').write_text(code+'\n')
PY
pnpm --filter @topos/app exec vitest run test/r29-diagnosis.temp.test.tsx
rm packages/topos-app/test/r29-diagnosis.temp.test.tsx
````

<!-- r29-repro:start -->

```tsx
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';
import { ownRoutesOf } from '@/app/composition/PluginPanelLayer.js';
import {
  pluginConfigEntries,
  pluginConfigTargets,
} from '@/features/capabilities/model/plugin-config.js';
import { SidebarSessionRow } from '@/features/conversation/ui/SidebarSessionRow.js';
import { createProviderPresentation } from '../../topos-plugin-external-agent/src/presentation.js';
import {
  externalTurnFooterEvent,
  externalMessageEvent,
} from '../../topos-plugin-external-agent/src/conversation-message.js';
import { GrantBand } from '../../topos-plugin-external-agent/src/surface/entries/grant.js';
import { TurnFooters } from '../../topos-plugin-external-agent/src/surface/entries/turn.js';
import { openOwnRoute } from '../../topos-plugin-external-agent/src/surface/shared/navigation.js';
import { createServerJournal } from '@topos/core/protocol';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
const manifest = JSON.parse(
  readFileSync('../topos-plugin-external-agent/package.json', 'utf8'),
).toposPlugin;
manifest.id = '@topos/plugin-external-agent';
afterEach(cleanup);
it('设置迁槽后旧会话导航缺目标，设置导航有目标', async () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: manifest.id,
      version: '1',
      digest: 'x',
      source: 'bundled',
      state: 'active',
      capability: manifest.capability,
      controls: manifest.declares.controls,
      surfaces: manifest.declares.surfaces,
    },
  ]);
  const navigation = ownRoutesOf(catalog, manifest.id, vi.fn());
  expect(navigation.targets['agent-runtimes']).toBeUndefined();
  expect(pluginConfigTargets(pluginConfigEntries(catalog, []))['agent-runtimes']).toBeTruthy();
  const call = vi.fn(async () => ({ targets: navigation.targets }));
  openOwnRoute({ call }, 'agent-runtimes');
  await act(async () => {});
  expect(call).toHaveBeenCalledTimes(1);
});
it('一次读取失败后同一客户端恢复，授权行不重读', async () => {
  const callControl = vi
    .fn()
    .mockRejectedValueOnce(new Error('fixture transport failure'))
    .mockResolvedValue({ profiles: [], checks: [] });
  const client = {
    callControl,
    call: vi.fn(async (method: string) =>
      method === 'composer.draft'
        ? { addressed: true, recipient: { id: 'fixture', label: '测试运行时' } }
        : {},
    ),
    report: vi.fn(async () => {}),
  };
  const view = render(<GrantBand client={client as never} root={document.createElement('div')} />);
  await waitFor(() =>
    expect(view.container.querySelector('[data-external-grant-state="problem"]')).not.toBeNull(),
  );
  view.rerender(<GrantBand client={client as never} root={document.createElement('div')} />);
  await act(async () => {});
  expect(callControl).toHaveBeenCalledTimes(1);
});
it('普通与外部执行会话均回退 SVG，pinned 通道使用声明图像', () => {
  const session = {
    sessionId: 'fixture',
    workspaceId: 'w1',
    phase: 'idle',
    pendingRequests: [],
    preview: '测试任务',
  } as const;
  const view = render(<SidebarSessionRow session={session} current={false} onSelect={() => {}} />);
  expect(view.container.querySelector('[aria-hidden="true"] svg')).not.toBeNull();
  view.rerender(
    <SidebarSessionRow
      session={{ ...session, summon: { provider: 'fixture', id: 'runtime' } }}
      current={true}
      onSelect={() => {}}
    />,
  );
  expect(view.container.querySelector('img')).toBeNull();
  view.rerender(
    <SidebarSessionRow
      session={{ ...session, presentation: { pinned: true, icon: 'data:image/png;base64,AA==' } }}
      current={false}
      onSelect={() => {}}
    />,
  );
  expect(view.container.querySelector('img')).not.toBeNull();
});
it('工具投影保留开始、输出与结束，空 observation 不造过程', () => {
  const p = createProviderPresentation('claude', 'fixture-turn');
  const started = p.observe({
    type: 'tool_use',
    id: 't1',
    name: 'Bash',
    input: { command: 'pwd' },
  });
  const done = p.observe({
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '测试输出' }] },
  });
  expect([...started.events, ...done.events].map((e) => e.type)).toEqual([
    'tool.started',
    'tool.progress',
    'tool.finished',
  ]);
  expect(p.observe({ type: 'system', subtype: 'init' }).events).toHaveLength(0);
});
it('只有脚注没有工具的成功外部回复也出现过程入口', async () => {
  const j = createServerJournal({ runId: 'fixture-run' });
  const events = [
    externalMessageEvent('fixture-run:answer', { name: '测试运行时' }, '', false),
    externalTurnFooterEvent({ id: 't1', ownerSessionId: 'fixture' }, 'fixture-run'),
    externalMessageEvent(
      'fixture-run:answer',
      { name: '测试运行时' },
      '测试答复',
      true,
      true,
      'completed',
    ),
  ];
  const transcript = events.map((e) => j.event(e)).reduce(applyFrame, emptyTranscript());
  const view = render(
    <TranscriptPane
      transcript={transcript}
      session={{ sessionId: 'fixture', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
      onReply={() => {}}
      onCancel={() => {}}
      onRespond={() => {}}
      onOpenFile={() => {}}
    />,
  );
  const summary = view.container.querySelector('[data-turn-process-summary]');
  expect(summary).not.toBeNull();
  expect(summary?.getAttribute('data-process-count')).toBe('1');
  fireEvent.click(summary!);
  expect(view.container.querySelectorAll('[data-row="tool"]')).toHaveLength(0);
});
it('脚注任务读取失败时内容为空', async () => {
  const client = {
    call: vi.fn(async (method: string) =>
      method === 'workspace.current' ? { workspace: { id: 'w1' } } : undefined,
    ),
    callControl: vi.fn(async () => {
      throw new Error('fixture');
    }),
    onInstances: (cb: Function) => {
      cb([{ key: 'k', payload: { sessionId: 'fixture', taskId: 't1', instructionId: 'i1' } }]);
      return () => {};
    },
    subscribe: () => () => {},
    report: vi.fn(async () => {}),
  };
  const view = render(
    <TurnFooters client={client as never} root={document.createElement('div')} />,
  );
  await act(async () => {});
  expect(view.container.querySelector('[data-external-turn-footers]')?.childElementCount).toBe(0);
});
it('真实工具帧从投影到成功回复处理记录不丢失', () => {
  const p = createProviderPresentation('claude', 'fixture-run');
  const tools = [
    ...p.observe({ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pwd' } }).events,
    ...p.observe({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '测试输出' }] },
    }).events,
  ];
  const j = createServerJournal({ runId: 'fixture-run' });
  const events = [
    externalMessageEvent('fixture-run:answer', { name: '测试运行时' }, '', false),
    ...tools,
    externalMessageEvent(
      'fixture-run:answer',
      { name: '测试运行时' },
      '测试答复',
      true,
      true,
      'completed',
    ),
  ];
  const transcript = events.map((e) => j.event(e)).reduce(applyFrame, emptyTranscript());
  expect(transcript.rows.filter((r) => r.kind === 'tool')).toHaveLength(1);
  const view = render(
    <TranscriptPane
      transcript={transcript}
      session={{ sessionId: 'fixture', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
      onReply={() => {}}
      onCancel={() => {}}
      onRespond={() => {}}
      onOpenFile={() => {}}
    />,
  );
  const summary = view.container.querySelector('[data-turn-process-summary]');
  expect(summary?.getAttribute('data-process-count')).toBe('1');
  fireEvent.click(summary!);
  expect(transcript.rows.find((r) => r.kind === 'tool')?.preview).toContain('测试输出');
  expect(
    view.container.querySelector('[data-turn-process-content]')?.childElementCount,
  ).toBeGreaterThan(0);
});
```

<!-- r29-repro:end -->

## 最终核对

- 诊断实验最终 7/7 通过；实验的异步 report mock、目录 fixture 包 id 和工具输出 preview 断言纠正后重跑，未修改产品实现。
- 最终只保留边界、本报告与 design.md 的 R29 边界/诊断阶段记录。无产品代码、依赖或守卫改动，无提交。
- 本轮没有界面实现、UX 初稿 PNG 或真机通过结论。第1项横移、第2项最终合成瑕疵、第4项首次失败原因仍待指挥取证。
- sumi delta 检查已运行并通过；最终文档状态再次检查结果见交付说明，不能替代真机证据。
