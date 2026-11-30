# R28a · 十二项真机问题诊断

日期：2026-11-30。基线：`188b7c275d263e0b072e1bfe22ed4ee4900e0df8`。本轮只诊断，不改产品、不加依赖、不改守卫、不提交。边界见仓库根 `specs/r28/boundary.md`，已运行 `boundary confirm`，输出“边界约定：已确认”。沿用领域无关、公开插件契约、缺少可选依赖显式降级、协议断代及人工留痕五类常设边界。

用户目标环境：桌面开发版，暗色、全窗夜雨读书插画壁纸、侧栏透明。输入证据是用户原话与指挥的截图描述；本工作区没有本次原始截图、异常堆栈、会话帧或真机进程。以下区分“源码确定”“最小复现确定”“真机归因待确认”。诊断期间的临时测试会删除，完整源码保存在本文附录，方便重跑。

## 结论与证据边界

| 项目                   | 已确认的事实                                                                                           | 尚需真机补证                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 1 / 10                 | 两条入口最终共用 PluginSurfaceHost；1 的文案精确对应 resource 分支；10 的按钮派发与 reducer 基线可工作 | 不能据此断言同根因；需分别记录是否进入 surface.open、动态 import 和 mount |
| 5                      | 收场帧不兜底定稿文本；缺失 message.end 后仍可传 animating=true                                         | 本次正常完成消息是否缺结束帧；或 WebKit 的壁纸/模糊重绘闪烁               |
| 6                      | 状态快照复用过滤隐藏会话的任务列表；重试只刷新同一连接；按钮无条件出现                                 | 本次会话是否被隐藏、普通任务是否正常入窗                                  |
| 7                      | auxiliary.route.get 经真实动作层刷新模型目录，回调更换引发反复读取；开关还受候选、读取和连接条件限制   | 真机具体触发哪一禁用条件、读取/保存错误码                                 |
| 11                     | full → icons → tight → wrapped 的几何选档，以及 8px 回升余量决定换行；没有保持跨会话同高的约束         | WebKit 下各会话的实测宽度与具体档位                                       |
| 2 / 3 / 4 / 8 / 9 / 12 | 已定位资产、终端背景与 padding、复合按钮尺寸、公共表面、审计按钮、固定排序函数                         | 4/8/9 的最终级联样式与盒模型需真机确认                                    |

首次假设曾认为第 10 项的设置遮罩未关闭，复现**否定**该假设：带 returnSettings 的打开动作会把 overlay 置为 none。不得按这个错误假设实施修复。第 1、5、10 项未确认真机唯一根因，本文不把候选分支冒充实测结论。

## 1 · 伙伴设置打不开（重点）

**现象**：抽屉已经打开，内部出现“插件界面在加载或启动时出错”和重新加载按钮。

**根因定位**：故障阶段已定位到 `resource`，底层异常尚未确定。`PluginSurfaceStates.tsx/failureText` 的该句只来自 resource；打开 RPC 被拒是 open，地址缺失是 address，超时是 timeout，文案不同。embedded 路径里动态模块加载、缺少挂载导出、挂载函数拒绝都会被 `EmbeddedPluginSurface.tsx` 末尾的无参 catch 合并成 resource，原始 error 被丢弃。**报错不是“按钮没有接线”，也不能仅凭文案判定插件未启用。**

**证据**：

- `packages/topos-app/src/app/composition/SessionIdentityHeader.tsx`：从 identity.settings 按 owner + surfaceId 找活动 route，打开 `SurfaceDrawer`。`SurfaceDrawer.tsx` 传入 panelInput、workspace、conversation、appearance。
- `packages/topos-plugin-companions/src/session-identity.ts` 指向 companions-home；`src/plugin.ts` 注册 route 和 `mountPluginSurface`，对应源码为 `src/surface/embedded.tsx`。
- 挂载首先 Promise.all 读取 workspace.list、surface.panel、appearance.tokens；任一拒绝会使挂载拒绝。前两者由平台提供默认返回；外观端口缺失会明确拒绝，但主入口正常传递了 appearance，不能直接认定此处漏传。
- 最小测试验证“外观端口缺失拒绝 / 存在成功”，这是判别分支，不是本次真机根因证明。
- 用 Node + jsdom **实际导入本工作区已有 dist/surface-app/embedded.js** 并传入正常初始能力：导出包含 `__toposSurfaceCss`、`mountPluginSurface`，挂载返回卸载函数。排除了本地这份产物“恒缺导出 / 恒不能挂载”，不覆盖 Tauri 自定义协议和真机那份产物。
- 桌面 embedded 地址来自 `plugin-surface-session.ts`；macOS 走 topos-plugin 自定义协议，Rust 资产转发在 `packages/topos-desktop/src-tauri/src/lib.rs`。不能用 Node 成功替代这段验证。

**建议修法**：先按下文真机取证得到 import 或 mount 的原始错误，再修对应资源/端口/启动失败。让通用加载层保留 error、阶段与 surface 身份用于诊断，产品仍展示可理解的恢复信息；不通过更改守卫或平台硬编码插件解决。当前证据不足以指定唯一产品补丁。

**验收方法**：在用户原微信来源会话打开、编辑、保存、关闭、再打开；检查读取的是目标伙伴档案；失败后重新加载能恢复。分别模拟模块请求失败与初始能力拒绝，诊断能区分两者。真机需记录模块 URL、响应状态/MIME、原始堆栈以及失败前的 plugin.surface.open 响应（凭证脱敏）。

## 2 · 对话图标未跟随应用图标

**现象**：梅莉对话头像为黑底白色 m。

**根因**：至少存在三条独立资产来源，产品默认头像没有使用 app icon。`ProductAvatar.tsx` 直接导入 `meyli-mark-forest.png` / `meyli-mark-cream.png`；`AppTranscript.tsx/TurnFace` 在没有 identity 且没有 speaker 时走它。identity 路径则走 `IdentityAvatar`，其空图退回名字首字；伙伴默认头像另由插件的 session-identity.ts / avatar-image.ts 提供。本轮直接查看插件默认头像 PNG 是人物插画，**不是白 m**，不能把白 m 误判为该插件图片或加载失败的默认字母。

**证据 / 文件**：`packages/topos-app/src/shared/ui/ProductAvatar.tsx`、同目录 `product-avatar.module.css`；应用图标现成来源 `packages/topos-app/src/assets/meyli/meyli-app-icon-128.png`（AboutCenter 已消费）；identity 路径在 `packages/topos-app/src/app/composition/SessionIdentityHeader.tsx` 和转录 TurnFace；伙伴资产 owner 在 `packages/topos-plugin-companions/src/session-identity.ts`、`src/avatar-image.ts`、`src/surface/avatar-presets.ts`。

**建议修法**：先在真机读取实际头像 img.src 和 data-brand-avatar 判明所走分支；产品默认头像改用统一应用图标来源。若用户“跟随”包含运行时切换 Dock 图标，需消费已有通用图标状态/资源契约，而不是复制一份静态默认图；伙伴 owner 保留自定义头像语义。平台不引入伙伴专有判断。

**验收方法**：对比应用图标、普通对话、微信来源对话、伙伴 identity 三处；亮暗和切换图标后均一致地执行用户决定，用户自设头像不被无条件覆盖。

## 3 · 终端背景与面板割裂

**现象**：xterm 为深色矩形，周围留白；标签、状态和新增按钮粗糙。

**根因**：外壳用 surface-card，xterm 单独从 `hsl(var(--card))` 生成不透明背景；screen 明确有 8px padding。两者不是同一表面，壁纸模式下区别更明显。当前 `new Xterm` 未配置 allowTransparency。

**证据 / 文件**：`packages/topos-plugin-terminal/src/surface/terminal-screen.tsx/appearance`，`terminal.module.css` 的 workspace、screen、viewport、toolbar、tabItem、icon；`workbench.module.css/fillPane` 已经 padding:0，不能只改外层 fillPane 就声称铺满。宿主高度链还应核对 `packages/topos-app/src/app/composition/ConversationPluginTab.tsx` 和 `app/routing/plugin-surface-host.module.css`。

**建议修法**：UX 初稿先约定唯一终端表面与标签栏尺度；移除 screen 外缘留白，xterm 与容器共用已解析的表面策略，透明策略与减少透明效果一起处理。保留字符对比度、选择、光标与 FitAddon 尺寸更新，不只把颜色改成透明。

**验收方法**：暗色壁纸、实色、亮色、减少透明效果；面板拖宽、缩窄、切标签、增删终端、滚动、选中复制、中文输入。记录 viewport 与面板边界，不用健康接口替代交互。

## 4 · 添加工作区选择行高度不足

**现象**：左侧图标块溢出行容器。

**根因定位**：复合内容被装进通用 Button，局部只设 min-height:76px，未解除公共按钮 height；图标源码实际为 42×42px（用户描述约 80px 不是源码尺寸）。插画控制样式和通用按钮几何会叠加；必须测实际类和 computed height，不能把图标尺寸猜成根因。

**证据 / 文件**：`packages/topos-app/src/features/workspaces/ui/CreateWorkspaceModal.tsx`、`create-workspace.module.css` 的 folderChoice/choiceIcon/choiceCopy；`packages/topos-ui/src/shared/theme/button-geometry.css` 为 .ant-btn 设 height/min-height 并清 padding-block；`packages/topos-ui/src/illustrated/controls.tsx` 对普通按钮增加插画，`controls.css` 另设按钮高度和插画宽度。

**建议修法**：该行定义为自适应内容高度的复合选择控件，明确 height:auto、内容 padding、窄窗换行与图标不收缩；复合行不混入普通按钮插画几何。只修该组件的语义与布局，不放松全局按钮守卫。

**验收方法**：真机量取行与每个子元素 rect，子元素上下界均在行内；默认与大字号、窄窗、多语言长度、键盘 Enter 和目录选择取消/失败均核对。

## 5 · 已完成助手消息持续闪烁（重点）

**现象**：无新输出时已完成消息仍闪烁，展开有记忆/思考记录与 3.6 秒耗时。

**根因定位**：确认了一个结束状态与文本状态不一致的代码缺陷，**未证实它是本次真机闪烁唯一原因**。`transcript-model.ts` 只在 message.end 定稿文本；run.finished 只新增结算行。`AssistantText` 使用 `live = !row.frozen`，`streaming = live || replying`，并向 MarkdownBody 传 `animating = live && Boolean(row.text)`。因此收场但未收到 message.end 时，轮次可以显示已工作时长，文本仍被当作流式。

**证据**：

- `packages/topos-core/src/loop/step.ts/endTextSegments` 成功请求发 message.end，注释明确失败/中止不发，并声称 run.finished 兜底；UI 的实际兜底没有实现。正常成功路径理论上应有 end，需查本次帧，不能从耗时推断有无 end。
- 临时测试经真实 `emptyTranscript → applyFrame(delta) → applyFrame(run.finished)` 验证 frozen 仍为 false；另验证完全定稿的 TranscriptPane 重复渲染六次保留同一 Markdown DOM 且 data-stream=static。memo 输入完全相同时会跳过渲染，因此该反证只排除“相同输入每次父渲染必闪”，不覆盖新行数组/异步主题重绘。
- `packages/topos-ui/src/shared/ui/MarkdownBody.tsx` 把 animating 交给 Streamdown；`TurnProcessSummary.tsx` 本身仅用户点击开合，无定时刷新。记忆来源在 owner 的 events.ts/display.ts，不是会持续订阅的 transcript-card。
- 仍待排除：真实帧重复/回放、虚拟器测高与滚动反馈、主题 style 写入导致 WebKit backdrop-filter 重绘。相关位置为 `use-transcript-virtualizer.ts`、`use-ready-conversation.ts`、`shared/theme/wallpaper-surfaces.css`。没有浏览器证据，不把其中任意一项写成已确认原因。

**建议修法**：对已证实的状态不一致，在所属 run 的结束/失败/停止路径统一终止文本流式表现，保持 run 隔离和历史回放；补缺 end 的行为用例。对真机若 frozen=true 仍闪，先定位 DOM 是否替换或只重绘，再修触发者，不能用全局关闭动效掩盖。

**验收方法**：正常完成、失败、中止、切会话回放分别检查终态文本停止流式；迟到旧 run 收场不能冻住新 run。真机保留过程记录展开态，连续观测无新输出时 DOM identity、data-stream、data-frozen 与动画；暗色壁纸和关闭壁纸作单变量对照。见下文只读采样脚本。

## 6 · 任务状态浮窗没有明确价值（重点）

**现象**：只有空态和“重试连接”，不知道操作入口，点击无变化。

**根因**：三个独立问题。

1. 数据覆盖不足：`packages/topos-host/src/task-status.ts/taskStatusSnapshot` 遍历工作区后调用 host.listSessions；`session-list.ts/listHostSessions` 最后过滤 presentation.hidden，会话 owner 为伙伴设置 hidden:true（`topos-plugin-companions/src/plugin.ts`），这类会话即使正在运行也可能不入 snapshot。活动来源不应直接等同“是否出现在普通任务列表”。
2. 重试没有重连动作：`TaskIsland.tsx` 中 retry 仅 setRefresh+1，effect 重读 task-island.preferences.get 和 task-status.snapshot，经**同一 bridge**；不调用 watchHostBridge，不重新发现端点。断开时 bridge 缺席，增加 refresh 也无从发出快照请求。独立组合根 `TaskStatusWindow.tsx` 另有 watchHostBridge 自动连接循环，但 retry 没有接上该循环的唤醒机制。
3. 入口与空态语义：TaskIslandWindowContents 无条件显示 retry；内容消费 notices，不是全部 snapshot.items。`advanceIsland` 初连只显示 running/queued/needs-input，历史完成/失败不显示，亲眼见到完成/停止仅保留 5 秒；空态没有解释这些规则。

**证据**：Provider 每次请求结束后排 1500ms 下一次轮询；snapshot 字段为 epoch/revision/connected/incompleteWorkspaceIds/items，connected 在 host 侧固定 true，不能作为传输健康证明。临时测试健康空快照仍有 retry，点击只把 snapshot 调用从 1 次变 2 次，所有调用仍是上述两个方法。已有 task-island-state 用例证明初连过滤及终态保留规则。

**建议修法**：任务状态数据源使用保持权限、归属和 run 状态的通用枚举机制，独立于普通列表的可见性，不在平台为特定插件加分支；活动项可跳转原工作区/会话。窗口显示连接状态、活动范围与空态下一步；仅真实连接故障显示重连入口，并接到实际连接管理器；业务读取失败使用“刷新/重试读取”语义，区分部分工作区不可读与网络断开。

**验收方法**：普通任务、隐藏于列表的会话、排队、待确认分别实际进入窗口；点击查看/处理触发 open_task_window 并返回正确会话；健康空态无重连按钮；断开后点击触发真实连接尝试，恢复后无需重开窗口；部分工作区不可读不能伪装成全空。已有 task-status-window 测试验证跳转与隐私遮挡，但它的模拟快照不经过 host.listSessions，不能覆盖此数据缺口。

## 7 · 辅助模型不能启用（重点）

**现象**：任务标题、下一步推荐都停在关闭/选择模型/未检查。

**根因**：已复现反复读取链路；另有明确的禁用矩阵，真机需据此判别。

真实入口：`AppWorkspace.tsx` 每次渲染调用 useGuardedWorkspaceCommands → `workspace-commands.ts` 创建新的 handleModelAction → `AppSettings.tsx` 将其注入 ModelSettingsProvider → `AuxiliaryRouteSettings.tsx/RouteRow` 的 useEffect 依赖 run。`runModelAction` 对 auxiliary.route.get 没有只读豁免，读取后也 model.list + plugin.list + dispatchLive(hydrate)。hydrate 令上层重渲染、run 换身份、清理前一读取并发起下一次 get。该循环可反复刷新旧的 enabled=false 配置或使初始读取被清理，缺少可观察的“正在读取/读取重试”恢复路径。

最小组件保留真实 runModelAction，仅替换 transport 与上层 hydrate 状态：一次挂载得到 **12 次 auxiliary.route.get、12 次 hydrate**，第 13 次以后人为保持 pending 防止无限运行；不是等待固定毫秒后断言。现有辅助模型测试使用稳定的 run mock，绕过动作层刷新，不能发现此循环。

精确禁用判据：`unavailable = !route || busy || !run || options.length === 0`，Switch 和 Select 共用。options 来自 port.models，排除 protocol=local-client 的 channel。已有模型全是本机客户端时仍可能 options=0，而页头空态仅在 port.models.length=0 显示；启用行没有对应原因，原因只出现在连接说明里。此分支是源码确定，不表示本次用户必然全用本机模型。

保存/检查链：save 真正调用 auxiliary.route.set，带 expectedRevision；异常会显示“配置未保存”，不是完全吞掉。返回 undefined 时静默不更新，但正常后端返回 revisioned 文档。`topos-host/src/auxiliary/routes.ts` 保存时 requireModel 并校验兼容性，拒绝 local-client；并未要求 enabled=true 前必须已有 profileIds，不能声称后端要求“先选后开”。连接检查另要求开启、首选模型存在、已打开任务；调用 auxiliary.generate(healthCheck:true)，与开关保存不同。

**证据 / 文件**：`packages/topos-app/src/features/models/ui/AuxiliaryRouteSettings.tsx`、`AuxiliaryModelsPage.tsx`；`features/models/model/model-action-refresh.ts`（只读集合缺 auxiliary.route.get）；`app/composition/app-flows.ts/runModelAction`、`workspace-commands.ts`；`packages/topos-host/src/auxiliary/routes.ts`、`q1-task-rpc.ts`。

**建议修法**：把用途只读查询按真实副作用分类，防止读配置刷新全局目录；稳定实际入口 run 的身份或让读取生命周期仅取决于用途、可见性和连接代。区分加载、失败、无支持模型、忙碌并提供可执行恢复，不把 model availability 与连接检查状态混为一谈。保留后端模型兼容性和修订检查。

**验收方法**：经真实动作层打开页面，静止时 get 不自激；可用远端模型可选择、启用、关闭、重新打开读回；只有 local-client、无模型、断连、get 失败、保存修订冲突各给明确原因和恢复动作；请求失败不得显示保存成功。启用不调用模型，连接检查才发生独立真实调用。

## 8 · 快捷键背景过深

**现象**：应用快捷键分组卡片比其他设置更深。

**根因定位**：源码没有该页独有的深色字面量。`AppShortcutSettings` 用公共 SettingsGroup，公共 rows 使用 surface-card；快捷键 `<kbd>` 又用 surface-card，产生嵌套表面；recorder 后续覆盖 surface-control。暗色壁纸下嵌套半透明表面会累积。整张分组卡片的深度差异仍需核对最终样式/是否嵌套，不能直接断言是 `.card`（该 CSS 类当前未被 JSX 使用）。

**证据 / 文件**：`packages/topos-app/src/features/preferences/ui/AppShortcutSettings.tsx`、`app-shortcut-settings.module.css`、`ShortcutRecorder.tsx`；公共 `packages/topos-ui/src/shared/ui/v6-controls.tsx` 与 `v6-controls.module.css/rows`；`packages/topos-app/src/shared/theme/wallpaper-surfaces.css` 定义暗色壁纸 surface-card，SettingsGroup 挂 data-wallpaper-surface。

**建议修法**：先对照另一设置页读 computed background/filter 和祖先表面；只保留一次卡片绘制，按键和按钮用统一控件表面，避免同一角色叠涂。不新增一套快捷键专用深浅色。

**验收方法**：同一窗口同一壁纸参数下并排采样快捷键与另一设置卡片；亮暗、减少透明效果、搜索无结果和录入弹窗；说明背景确有统一且焦点可辨。

## 9 · 审计内容重叠

**现象**：副标题与下一行标题重叠，长路径和哈希尤甚。

**根因定位**：多行审计记录使用通用 text Button；局部 auditRow 虽写 height:auto、padding:16px、line-height:1.6，但公共按钮、运行时 antd 与文本包装仍参与尺寸约束。源码不能支持“忘写 height:auto”的简单结论。应核对最终 winning rule 和 Button 的实际 span 包装是否改变 grid，而非一味加固定行高。

**证据 / 文件**：`packages/topos-app/src/features/security/ui/SecurityAuditList.tsx`、`security-center.module.css` 的 auditRow/auditSummary/auditStatus；`packages/topos-ui/src/shared/theme/button-geometry.css`、`illustrated/controls.tsx`。摘要与目标都允许两行，可能叠加时间/状态列；窄窗 auditRow 改为一列，总高度必须按内容计算。

**建议修法**：用适合多行可点击记录的行结构与布局，确保内容高度进入父行计算，保留按钮/键盘可达和打开详情；若确由级联压成按钮高度，仅局部解除高度/包装冲突。无需放宽公共几何约束或降低字号。

**验收方法**：短记录、两行标题、长路径+完整哈希、无目标、执行状态、窄窗、大字号；检查相邻行 rect 不相交、子内容在父行内，Tab/Enter 能打开对应详情。视觉需真实浏览器，jsdom 不提供布局证据。

## 10 · 多个插件设置点击无反应（重点）

**现象**：设置目录内多个插件行的“设置”按钮无反应。

**根因定位**：尚未复现真机故障；与第 1 项共用后半段，但当前没有同根因证据。

真实链路为 `SettingsDirectory.tsx/PluginSettingsDirectory` → AppSettings 的 configure → open-plugin-config（含 returnSettings）→ reduceApp → WorkspaceRoutes 的 configEntries / RetainedConfigPages → PluginConfigPage → SettingsSurface → PluginSurfaceHost。按钮不是空回调。`AppPanes.tsx` 中插件集合详情的配置入口也调用同一打开动作，但一般不带 returnSettings；应先确认用户是哪条入口。

**证据**：

- reducer 最小复现：带 returnSettings 后 route=plugins、pluginConfig 正确且 overlay=none，排除“目录入口被设置遮罩盖住”。不带 returnSettings 则保留原 overlay，正常插件列表入口原本就是 none；仅异常交叉入口可另行核对。
- 设置目录真实组件按钮的最小测试验证派发正确 pluginId 和返回位置；构造有效 settings 目录，避免只测一个孤立 onClick。测试里的两个中文按钮字符可能被 antd 插空格，定位按可访问名称处理，这不是产品点击失败。
- 已有 plugin-config-navigation 两条测试验证配置贡献与额外设置界面接到 PluginSurfaceHost，但 mock 了 host，不能证明实际模块能加载。
- `pluginConfigEntries` 收所有非诊断 settings 或模型槽；目录按钮资格来自活动的非诊断 settings。正常同一 catalog 下二者一致；不应无证据归因 settingsPlacement 不匹配。
- 第 1 项已进入 resource；第 10 项描述没有错误面、没有 RPC/DOM 记录。若点击后根本没有 plugin.surface.open，则先查导航守卫、条目匹配、保留层/可见性，不能修动态 import；若已打开并 resource，才合并进第 1 项加载调查。

**建议修法**：先用真机下列步骤定位分叉。仅对已确认断点修复，不预先修改所有插件，不把按钮一律改成跳主插件页。公共错误诊断应保留原始阶段，资格计算继续消费同一公开目录。

**验收方法**：逐一从设置目录及插件详情打开外部工具、记忆、SSH、终端、网页访问、知识库；能看见实际 owner 表单并保存，返回位置正确；停用/失败/重试路径有明确反馈。记录每个按钮点击后 active config 页、hidden/inert 状态、open RPC 和模块请求；相同错误堆栈才可合并根因。

## 11 · 切会话输入框高度跳动（重点）

**现象**：模型/思考控件有时被挤到第二行。

**根因**：当前布局主动按内容几何换档并允许末档换行，没有跨会话保持工具行高度的产品约束。它不是单纯按窗口媒体断点决定。相同窗口内不同工作区标签、权限文本、模型名/图标、思考、插件动作、收件人、右面板宽度都会改变测量；切换时回调 ref 重新绑定会重置 current=null，同样几何可能失去上一档的迟滞状态。

**证据 / 文件**：`packages/topos-app/src/features/conversation/ui/composer/composer-toolbar-fit.ts`、`use-composer-toolbar-fit.ts`、`app-composer.module.css`、`AppComposer.tsx`。

判据详情：

- 每次 clone 工具条试排 full/icons/tight/wrapped；测 `getBoundingClientRect`、scrollWidth、子项尺寸；ResizeObserver 与 subtree childList/characterData 变化都会重测。
- full 要工作区/权限/思考标签各至少 min(自然宽度,24px)，模型至少 min(自然宽度,48px)；icons 不要求思考文字，tight 仅保留模型最小文字判据；收件人另要求至少 min(自然宽度,24px)。容差 0.5px。
- 控件不得超出外框超过 0.5px，也不得横纵方向同时重叠超过 0.5px。
- chooseToolbarFit 选首个可用档；回升到更宽松档还要在减去 8px 的宽度下通过。全不通过也强制返回 wrapped，故它不是“wrapped 已经能放下”的保证。
- wrapped CSS 对 toolbar 设置 flex-wrap:wrap，对 toolbarRight 设置 flex-basis:100% + flex-wrap:wrap；模型去第二行直接增加高度。
- 纯函数复现：current=null 且 tight 可用会选 tight；current=wrapped、同一 fits 但无 spare 则仍选 wrapped。这个反例解释临界宽度下不同访问历史也可能带来不同高度；不证明真机发生无限选档振荡。

**建议修法**：先出 UX PNG 约定固定的工具布局轨道、最小模型可读宽度与窄窗策略；在同宽同作用域的会话间保持稳定行数，高度变化应由明确窄窗模式触发，避免内容测量历史决定页面跳动。保留真实模型/权限操作和插件公开动作，不能仅隐藏模型选择。

**验收方法**：固定窗口/右面板宽度，反复切换长短标题、不同模型/思考档、含插件动作/收件人的会话，记录 composer rect 与 toolbarFit；再主动调整窗口检验窄窗策略。焦点、弹出菜单、发送快捷键不回归。下方采样不含隐藏 probe，避免把试排克隆误算成第二个输入框。

## 12 · 外部助理消息通道分组内置顶

**现象**：微信通道固定排在工作区列表底部。

**根因**：上一轮的明确排序规则；`packages/topos-app/src/shared/lib/fixed-session-order.ts/fixedSessionOrder` 对 pinned 与普通项返回 pinned 在后。`features/conversation/model/task-view.ts/taskViewSessions` 和 `shared/lib/recency.ts` 都调用它，默认排序与任务视图必须一并复核。`app/shell/SidebarWorkspaceGroups.tsx` 负责分组呈现，不该硬编码通道名字来挪位置。

**建议修法**：通用 fixed/pinned 分组改为普通任务之前，保留组内稳定次序与既有标题/创建时间/标识决胜规则；按用户决定覆盖 R27 底部规则。不要在平台出现具体通道判断，也不改伙伴隐藏会话归属。

**验收方法**：每个工作区至少两个固定来源项与普通任务，活动/创建两种排序下固定组始终在上、内部不随普通任务更新跳动；切工作区、重启和新建普通任务复验。

## 真机交给指挥的命令与判别记录

本轮不连接真机，不改变本机产品配置。指挥在独立会话运行桌面开发版；当前机器冷编译沿用已记录 SDK 绕法（只放命令环境，不写入项目脚本）：

```bash
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop dev
```

先保留失败现场再重建。开发服务仅 app 源码直读，UI 和插件实际消费 dist（见 general-guidelines.md）；源码单测通过不证明真机在跑同一产物。记录 git rev-parse HEAD、模块响应 URL、包版本与 dist 时间戳。确需排除旧产物时再运行以下命令并 reload，前后分别留证，不把重建后恢复伪装成源码修复：

```bash
pnpm --filter @topos/ui build
pnpm --filter @topos/plugin-companions build
```

1/10：打开 WebView 开发者工具，Network 保留日志、Sources 打开“遇到已捕获异常也暂停”。在 `EmbeddedPluginSurface` 的 import.then / mountVisible / catch 断点记录异常；在 performRequest 和 plugin.surface.open 断点区分 RPC、地址、导入、初始请求和挂载阶段。不要复制凭证。第 10 项按钮可先确认 click 是否触达、配置页是否存在及 hidden/inert；若加载层完全未到，回溯 reducer/导航守卫。

5/11：在故障会话 WebView 控制台运行下列只读采样；它只记录几何、状态与节点是否替换，不抓取正文或凭证。运行后保持无新输出，再切换会话；完成调用 stopR28Probe()。不依赖固定 sleep 断言。

```js
(() => {
  let previous;
  let pending = false;
  const rows = [];
  const sample = () => {
    pending = false;
    const node = [...document.querySelectorAll('[data-md]')].findLast(
      (e) => e.getClientRects().length,
    );
    const toolbar = [...document.querySelectorAll('[data-toolbar-fit]')].find(
      (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden',
    );
    const form = toolbar?.closest('form');
    const box = form?.getBoundingClientRect();
    const entry = {
      at: performance.now(),
      replaced: !!previous && previous !== node,
      frozen: node?.dataset.frozen,
      stream: node?.dataset.stream,
      highlight: node?.dataset.mdHighlight,
      fit: toolbar?.dataset.toolbarFit,
      width: box?.width,
      height: box?.height,
      animations: document.getAnimations().length,
    };
    previous = node;
    rows.push(entry);
    if (rows.length > 300) rows.shift();
  };
  const tick = () => {
    if (!pending) {
      pending = true;
      requestAnimationFrame(sample);
    }
  };
  const observer = new MutationObserver(tick);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      'data-frozen',
      'data-stream',
      'data-md-highlight',
      'data-toolbar-fit',
      'style',
      'hidden',
    ],
  });
  window.addEventListener('resize', tick);
  window.stopR28Probe = () => {
    observer.disconnect();
    window.removeEventListener('resize', tick);
    console.table(rows);
    return rows;
  };
  sample();
})();
```

判别：终态 frozen=false 支持第 5 项定稿缺口；frozen=true、节点不变仍闪，继续 WebKit 图层/壁纸单变量对照；节点持续被替换则沿虚拟器、key、回放订阅追踪。不能看到重复渲染就认定它等同可见闪烁。第 11 项对照各会话 fit、width、height；几何不变但档位不同先查 8px 迟滞与 ref 重置。

4/8/9：Inspect 实际元素，记录 getBoundingClientRect、scrollHeight、computed height/min-height/max-height/padding/line-height/background/filter 及 winning stylesheet。审计用 data-audit-event 定位；工作区用 data-workspace-pick-folder；快捷键用 data-app-shortcut-settings、公共 data-wallpaper-surface。测量祖先表面以区分多层绘制与单层颜色值。

## 验证回执

- 已有定向测试：plugin-config-navigation、auxiliary-models-page、task-island-state、task-status-window，共 4 文件 8 用例通过（退出 0）。覆盖基线行为，不代表故障都已复现或修好。
- 附录诊断测试：最终结果见下方补记；早期诊断失败用于否定遮罩假设，以及修正测试组件导出/fixture/按钮名称定位，未改产品实现。
- Node + jsdom 的实际伙伴 dist 模块导入/挂载退出 0；不覆盖 WebKit 自定义协议。
- 没有修改核心逻辑，因此没有产品修复的 Red/Green、变异或真机验收可声明。后续界面实施前仍必须先出 PNG、写 design/spec。

## 附录 A · 可重复的沙箱诊断

以下是本轮运行的临时测试源码。只证明标注的机制，不是产品修复用例。没有保留在产品测试目录，避免诊断文件进入长期行为基线。运行时提取后用 finally 删除，若目标文件已存在则拒绝覆盖。

````bash
python3 - <<'PYR28'
from pathlib import Path
import subprocess
report = Path('openspec/changes/topos-desktop-ux-v6/slices/r28-diagnosis.md').read_text()
code = report.split('<!-- r28-diagnostic-source -->\n```tsx\n', 1)[1].split('\n```', 1)[0]
target = Path('packages/topos-app/test/r28-diagnostic.test.tsx')
assert not target.exists(), '已有同名文件，停止以免覆盖'
try:
    target.write_text(code)
    subprocess.run(['pnpm', '--filter', '@topos/app', 'exec', 'vitest', 'run', 'test/r28-diagnostic.test.tsx'], check=True)
finally:
    target.unlink(missing_ok=True)
PYR28
````

<!-- r28-diagnostic-source -->

```tsx
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';
import { pluginConfigEntries } from '@/features/capabilities/model/plugin-config.js';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { runModelAction } from '@/app/composition/app-flows.js';
import { AuxiliaryRouteSettings } from '@/features/models/ui/AuxiliaryRouteSettings.js';
import { ModelSettingsProvider } from '@/features/models/application/model-settings-context.js';
import {
  TaskIslandProvider,
  TaskIslandWindowContents,
} from '@/features/conversation/ui/tasks/TaskIsland.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import {
  chooseToolbarFit,
  fitsToolbarGeometry,
} from '@/features/conversation/ui/composer/composer-toolbar-fit.js';
import {
  emptyTranscript,
  applyFrame,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { performAppearanceRequest } from '@/app/routing/plugin-surface-appearance.js';

afterEach(cleanup);
it('R10 排除 reducer 未关闭设置遮罩', () => {
  const state = { ...initialState(), overlay: 'settings' as const };
  const next = reduceApp(state, {
    type: 'open-plugin-config',
    pluginId: 'fixture',
    returnSettings: { pane: 'plugins', title: '插件' },
  });
  expect(next.pluginConfig?.pluginId).toBe('fixture');
  expect(next.route).toBe('plugins');
  expect(next.overlay).toBe('none');
  expect(next.route === 'plugins' && next.overlay !== 'settings').toBe(true);
  const direct = reduceApp(state, { type: 'open-plugin-config', pluginId: 'fixture' });
  expect(direct.overlay).toBe('settings');
});
it('R7 真实 model action 读取用途也触发 hydrate，内联 run 随渲染重建造成重读', async () => {
  let gets = 0;
  let hydrates = 0;
  const bridge = {
    call: vi.fn(async (method: string) => {
      if (method === 'auxiliary.route.get') {
        gets += 1;
        if (gets > 12) return new Promise(() => undefined);
        return { revision: 0, value: { enabled: false, profileIds: [] } };
      }
      if (method === 'model.list') return { currentId: null, profiles: [], channels: [] };
      return [];
    }),
  };
  function Harness() {
    const [version, setVersion] = useState(0);
    return (
      <ModelSettingsProvider
        value={{
          run: (m, p) =>
            runModelAction(bridge as never, m, p, (a) => {
              if (a.type === 'hydrate') {
                hydrates += 1;
                setVersion((v) => v + 1);
              }
            }),
          models: [{ id: 'm', displayName: '可用模型', channelId: 'c' }] as never,
          channels: [],
          currentModelId: null,
        }}
      >
        <span data-version={version} />
        <AuxiliaryRouteSettings visible />
      </ModelSettingsProvider>
    );
  }
  render(<Harness />);
  await waitFor(() => expect(gets).toBeGreaterThan(8));
  expect(hydrates).toBeGreaterThan(4);
  console.log('R7', { gets, hydrates });
});
it('R6 健康快照为空时仍有 retry，点击仅重读同一 bridge', async () => {
  const call = vi.fn(async (method: string) =>
    method === 'task-status.snapshot'
      ? { epoch: 'a', revision: 1, connected: true, incompleteWorkspaceIds: [], items: [] }
      : { enabled: false, position: 'top', display: 'main' },
  );
  const runtime = {
    bridge: { call },
    workspaceId: 'w',
    workspaces: [],
    refresh: async () => {},
    open: vi.fn(),
    create: async () => {},
    select: async () => {},
    prefill: () => {},
    configureModel: () => {},
    modelReady: true,
  };
  const view = render(
    <TaskRuntimeProvider {...(runtime as never)}>
      <TaskIslandProvider>
        <TaskIslandWindowContents />
      </TaskIslandProvider>
    </TaskRuntimeProvider>,
  );
  await waitFor(() =>
    expect(call.mock.calls.filter(([m]) => m === 'task-status.snapshot')).toHaveLength(1),
  );
  fireEvent.click(view.getByRole('button'));
  await waitFor(() =>
    expect(call.mock.calls.filter(([m]) => m === 'task-status.snapshot')).toHaveLength(2),
  );
  expect(
    call.mock.calls.every(([m]) =>
      ['task-status.snapshot', 'task-island.preferences.get'].includes(m),
    ),
  ).toBe(true);
});
it('R11 档位耗尽必然 wrapped，已换行恢复还要求 spare', () => {
  expect(chooseToolbarFit(null, [false, false, false, false], [false, false, false, false])).toBe(
    'wrapped',
  );
  expect(
    chooseToolbarFit('wrapped', [false, false, true, true], [false, false, false, false]),
  ).toBe('wrapped');
  expect(chooseToolbarFit(null, [false, false, true, true], [false, false, false, false])).toBe(
    'tight',
  );
  expect(
    fitsToolbarGeometry(
      { left: 0, right: 300, top: 0, bottom: 32 },
      [
        { left: 0, right: 120, top: 0, bottom: 32 },
        { left: 119, right: 300, top: 0, bottom: 32 },
      ],
      false,
    ),
  ).toBe(false);
});
it('R5 已定稿文本在重复父渲染下保留 DOM，排除单纯重渲染必闪', async () => {
  const transcript = {
    rows: [
      {
        id: 'text',
        kind: 'text',
        role: 'assistant',
        frozen: true,
        seq: 1,
        text: '处理结果',
        runId: 'r',
      },
      {
        id: 'end',
        kind: 'notice',
        frozen: true,
        seq: 2,
        runStatus: 'ok',
        durationMs: 3600,
        runId: 'r',
      },
    ],
    lastSeq: 2,
    seen: new Set(),
  };
  const props = {
    transcript,
    session: { phase: 'idle', pendingRequests: [] },
    onAnswer: vi.fn(),
  } as never;
  const view = render(<TranscriptPane {...props} />);
  const first = view.container.querySelector('[data-md]');
  expect(first).not.toBeNull();
  for (let n = 0; n < 6; n += 1) view.rerender(<TranscriptPane {...props} />);
  expect(view.container.querySelector('[data-md]')).toBe(first);
  expect(first?.getAttribute('data-stream')).toBe('static');
});
it.each(['ok', 'error', 'interrupted'])(
  'R5 %s 收场未收到 message.end 时仍保留未定稿文本',
  (status) => {
    let t = emptyTranscript();
    t = applyFrame(t, {
      kind: 'event',
      seq: 1,
      runId: 'r',
      event: { type: 'message.delta', channel: 'answer', text: '结果' },
    } as never);
    t = applyFrame(t, {
      kind: 'event',
      seq: 2,
      runId: 'r',
      event: { type: 'run.finished', status, usage: { wallMs: 3600 } },
    } as never);
    expect(t.rows.find((r) => r.kind === 'text')?.frozen).toBe(false);
  },
);
it('R1 缺少外观端口会在挂载初始请求拒绝，健康端口正常', async () => {
  await expect(
    performAppearanceRequest(undefined, { capability: 'appearance.tokens', input: {} }),
  ).rejects.toThrow();
  await expect(
    performAppearanceRequest({ tokens: () => ({ appearance: { scheme: 'dark' } }) } as never, {
      capability: 'appearance.tokens',
      input: {},
    }),
  ).resolves.toEqual({ appearance: { scheme: 'dark' } });
});

it('R10 设置目录真实按钮派发配置动作', async () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: 'fixture',
      version: '1',
      digest: 'd',
      source: 'bundled',
      state: 'active',
      capability: { title: '配置能力', description: '配置' },
      surfaces: [
        {
          id: 'settings',
          title: '公开配置',
          icon: 'sliders',
          slot: 'settings',
          layout: 'page',
          lifecycle: 'runtime',
          settingsPlacement: 'pane',
          settingsGroup: 'extensions',
          description: '公开配置',
        },
      ],
    },
  ]);
  const dispatch = vi.fn();
  const view = render(
    <AppSettings
      initialPane="plugins"
      pluginCatalog={catalog}
      pluginConfigs={pluginConfigEntries(catalog, [])}
      dispatch={dispatch}
    />,
  );
  fireEvent.click(await view.findByRole('button', { name: /^设\s*置$/ }));
  expect(dispatch).toHaveBeenCalledWith({
    type: 'open-plugin-config',
    pluginId: 'fixture',
    returnSettings: { pane: 'plugins', title: '插件' },
  });
});
```

## 附录 B · 伙伴产物挂载与真机启动

以下是本轮执行过的 Node 复现形态，只验证模块求值、三个初始能力请求和 mount 函数返回；React 后续异步读取及档案编辑并未验收。它不修改产品数据。

```bash
node --input-type=module <<'JSR28'
import {createRequire} from 'node:module';
const req=createRequire(process.cwd()+'/packages/topos-app/package.json');
const {JSDOM}=req('jsdom');
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'http://127.0.0.1',pretendToBeVisual:true});
for(const k of ['window','document','navigator','HTMLElement','Element','SVGElement','ShadowRoot','getComputedStyle','MutationObserver']) {
  Object.defineProperty(globalThis,k,{value:k==='getComputedStyle'?dom.window[k].bind(dom.window):dom.window[k],configurable:true});
}
globalThis.requestAnimationFrame=dom.window.requestAnimationFrame.bind(dom.window);
globalThis.cancelAnimationFrame=dom.window.cancelAnimationFrame.bind(dom.window);
try {
  const m=await import('./packages/topos-plugin-companions/dist/surface-app/embedded.js');
  console.log('module exports',Object.keys(m));
  const stop=await m.mountPluginSurface(document.getElementById('root'),{
    call:async k=>k==='workspace.list'?{currentWorkspaceId:'scope'}:k==='surface.panel'?{input:{view:'profile',companionId:'c'}}:{appearance:{scheme:'dark'}},
    callControl:async()=>[],onLocation:()=>()=>{}
  });
  console.log('mount resolved',typeof stop);
  stop();
} catch(e) { console.error(e.stack);process.exitCode=1; }
window.close();
JSR28
```

本轮结果：`module exports [ '__toposSurfaceCss', 'mountPluginSurface' ]`，`mount resolved function`，退出 0。保留原 dist 后先做真机首轮取证，不先重建抹去产物不一致证据。开发服务器默认消费工作区包 dist，Vitest 别名消费 src，见 `control/rules/general-guidelines.md`；源码单测通过不能证明真机产物相同。

需要指挥在真机工作区执行的启动命令（本轮未执行）：

```bash
SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk pnpm --filter topos-desktop dev
```

SDKROOT 是这台已知 SDK/链接器不匹配机器的临时环境参数；其他机器按其有效 SDK 启动。在 WebView 检查器 Sources 开启 pause on caught exceptions，然后分别重试伙伴抽屉和两个设置插件；记录首个 import/mount 拒绝，而非最后的统一产品提示。若需要核对产物，可在取证后构建相关 owner 并 reload，不以重建后成功倒推原先唯一根因。

## 最终回执

- 诊断临时用例：`pnpm --filter @topos/app exec vitest run test/r28-diagnostic.test.tsx`，10/10 通过，耗时 7.80 秒；其中断言的是现存缺陷/排除假设，不是“十项修复已通过”。R7 输出 gets=12、hydrates=12。临时文件已归档到本文附录后删除。
- 既有相关用例：plugin-config-navigation（2）、auxiliary-models-page（4）、task-island-state（1）、task-status-window（1），共 8/8 通过。
- 本轮未运行浏览器或桌面真机，未生成 UX PNG，未改产品行为；PNG 是后续界面实施的前置工作。
- Sumi：`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 返回 `PASS check#r20261130162332718-908537 tier=delta`，退出 0，边界已确认，无 next；5 条 protected-paths finding 均为 info，不是本轮修改了那些文件。最终工作区只有本文、design.md 和 specs/r28/boundary.md 三份文档。没有据此宣称真机验收通过。`git diff --check` 退出 0。未提交。
