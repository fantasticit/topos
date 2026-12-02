# Q1 gallery 界面初稿

状态：已迁移至真实组件 gallery，待指挥浏览器审阅。旧 13 份独立 HTML 已删除，不再作为视觉依据。本轮不接能力层，业务交互仍不接产品能力；本轮仅按审阅意见调整共用初始焦点；所有样例与交互仅在 gallery 内存中存在，不调用宿主、模型、真实存储或系统剪贴板。

## 打开与状态

应用开发服务器根目录为 `packages/topos-app`。以下均为相对开发服根目录的地址，沿用指挥启动的端口。主入口为 `/gallery/q1-tasks.html`，默认 `scene=history&state=main&scheme=light`。右下角“本地样例”浮动按钮展开小面板，切换场景、状态和亮暗；默认收起，避开输入器发送操作与应用壳标题栏。它属于验收工具，不进入产品。

每个入口均支持 `state=main|empty|loading|error|unconnected`，缺省为有数据的主态；`scheme=light|dark`。按责任范围切状态：例如收件箱状态只替换侧栏，恢复状态只替换恢复弹窗，保留背后的当前任务上下文。文件恢复、在线分享、朗读和语义检索按既有边界保持未连接，主态也不伪造可用服务。

参照路径缩写：C = `/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/`；截图目录 D = `<reference-root>`。

## 全部入口与 Cindy 对照

| 初稿编号 | 功能与实际位置                                                                                  | gallery 入口                                                                                                                                                                        | Cindy 参照                                                                                                                                                           |
| -------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1-01    | G01：对话流消息悬浮菜单；最后提问可编辑，早期提问可分叉；提问与回答删除范围分开                 | [消息操作](/gallery/q1-tasks.html?scene=history)；[直接查看编辑](/gallery/q1-tasks.html?scene=history&action=edit)；[删除确认](/gallery/q1-tasks.html?scene=history&action=delete)  | C `components/chat/UserMessageEditBox.tsx`、`useDeleteMessage.ts`；D `home-dark.png` 仅作壳与密度参照                                                                |
| Q1-02a   | G01：消息菜单进入复制范围确认；提问复制之前内容并预填，回答复制到整轮结束                       | [创建分叉](/gallery/q1-tasks.html?scene=fork)；[从回答分叉](/gallery/q1-tasks.html?scene=fork&role=assistant)                                                                       | C `components/chat/useForkAtMessage.ts`；对应实机弹窗截图缺失，以源码为准                                                                                            |
| Q1-02b   | G01：当前任务上的任务族导航，独立分支选择                                                       | [任务分支](/gallery/q1-tasks.html?scene=branches)                                                                                                                                   | C `features/cc-agent/SessionBranchTreeDialog.tsx`，宽度上限 620px                                                                                                    |
| Q1-02c   | G01：新分支仍在任务壳内，真实输入器预填源提问；回答分叉不预填                                   | [新分支对话](/gallery/q1-tasks.html?scene=branch-result)                                                                                                                            | C `components/chat/useForkAtMessage.ts` 的复制边界与输入预填；D `home-dark.png` 仅作任务壳参照                                                                       |
| Q1-03    | G01：提问菜单上的回退预览，显示实际选择轮次范围；文件恢复不可用                                 | [回退预览](/gallery/q1-tasks.html?scene=rewind)                                                                                                                                     | C `components/chat/RewindPreviewDialog.tsx`；默认 560px，固定操作区、正文滚动                                                                                        |
| Q1-04    | G02：插件自己的预览入口；位于真实对话输入区，状态按钮打开目标弹窗；暂停、清除和重新设置仅改内存 | [持续目标](/gallery/contribution-preview.html?entry=/@fspackages/topos-plugin-goal/gallery/goal-preview.js)                                                                         | C `components/new-chat/NewGoalDialog.tsx`、`GoalIndicator.tsx`、`GoalAdvancedLimits.tsx`；无对应实机截图                                                             |
| Q1-05    | G03：长对话右侧提问导航轨；点击定位，浮层预览提问与回答摘要                                     | [对话导航](/gallery/q1-tasks.html?scene=navigation)                                                                                                                                 | C `components/chat/MessageNavRail.tsx`，内容旁轻量导航与浮层预览                                                                                                     |
| Q1-06    | G03：回答操作中的本地图片预览，保留任务背景；在线分享、朗读未连接                               | [图片分享](/gallery/q1-tasks.html?scene=image)                                                                                                                                      | C `components/chat/useCopyAsImage.tsx`；其机制为正文选取与图片复制，预览对话框沿用 Topos 实际浮层规范                                                                |
| Q1-07    | G04：当前任务控制；任务静音与本轮贡献控制分组，不与全局启用混淆                                 | [任务控制](/gallery/q1-tasks.html?scene=controls)                                                                                                                                   | C `features/cc-agent/sidebar/SessionTaskMenu.tsx`、`TaskRuntimePluginsDialog.tsx`；460px，分组、开关与不可用说明                                                     |
| Q1-08    | G04：任务背景上的中断恢复清单，可继续与需核对分开，未知接收项不可选                             | [中断恢复](/gallery/q1-tasks.html?scene=recovery)                                                                                                                                   | C `features/cc-agent/InterruptedTasksResumeDialog.tsx`，460px；固定底部操作、逐任务勾选                                                                              |
| Q1-09    | G05：应用搜索入口中的正文检索；工作区范围、正文摘要和命中位置                                   | [正文检索](/gallery/q1-tasks.html?scene=search)                                                                                                                                     | Cindy 正文检索机制见 change 的能力调研；对应完整正文搜索界面未确认，不将文件搜索面板冒称同一界面。本稿沿用已对齐的 Topos 搜索浮层                                    |
| Q1-10    | G06：真实侧栏“收件箱”四区，与普通任务列表互斥；完成、提前取回、延期仅改本地样例                 | [任务收件箱](/gallery/q1-tasks.html?scene=inbox)；[延期弹层](/gallery/q1-tasks.html?scene=inbox&detail=snooze)                                                                      | C `features/cc-agent/sidebar/TaskInbox.tsx`、`SessionSnoozeAction.tsx`；复用任务行，延期弹层约 256px。**已移除**（2026-12-02，收件箱整体删除，gallery 场景随之删除） |
| Q1-11    | G07：任务组织入口，标签目录与关联、重命名/删除；视图和导航独立页签                              | [任务标签](/gallery/q1-tasks.html?scene=organization)；[视图](/gallery/q1-tasks.html?scene=organization&tab=view)；[导航](/gallery/q1-tasks.html?scene=organization&tab=navigation) | C `features/task-tags/TaskTags.tsx`、`components/layout/MainLayout.tsx`；图标菜单、固定底部、独立编辑/删除确认；视图沿用现有 antd 控件                               |
| Q1-12    | G27：真实设置壳“模型 → 辅助模型”；用途模型、触发开关与检查反馈                                  | [辅助模型](/gallery/q1-tasks.html?scene=assistance)                                                                                                                                 | C `components/settings/AuxiliaryModelSection.tsx`、`TipsSection.tsx`；选择区域至多 320px；D `settings-model-groups-dark.png` 仅作设置壳层级参考                      |
| Q1-13    | G33：真实设置壳“通用 → 语言”，与回答语言分开；本地化错误预览                                    | [显示语言](/gallery/q1-tasks.html?scene=language)                                                                                                                                   | C `components/settings/LanguageSection.tsx`；D `settings-general-dark.png`，语言组、行名/说明与右侧选择器                                                            |

上述 Q1 编号为新增功能初稿编号，不占用或冒称旧 `routes.csv` 场景完成。主要界面 15 个（14 个平台 scene + 1 个插件入口）；编辑/确认/延期及组织页签为同入口下的交互状态。

## 复用与边界

- 实际使用 `AppShell`、`AppSidebar`、`WorkspaceHeader`、`SettingsShell`、`SidebarSessionRow`、`AppComposer`、`UserMessage`、`MarkdownBody`、`ProductAvatar`；新增功能只在 gallery 中组合，没有修改这些产品组件的行为。
- 控件来自 antd；浮层走真实 `AppModal`，设置行/组走 `@topos/ui/v6.js`。颜色与字号均消费主题 token；亮暗由真实 `antdTheme` 与 `applyAppearance` 驱动。默认实底、减少动态，窄窗复用 `useCompactViewport` 与壳的抽屉侧栏。
- 260px 任务/设置侧栏与现有 R1 壳保持一致；设置阅读宽度、32px 间距由真实设置壳拥有。Cindy 对应弹窗有实数约束时按源码参考：分支 620px，恢复/任务控制 460px；不复制参考产品金额、设备、模型版本或任务样本。
- 持续目标 UI 与文字只在插件 gallery。平台 `contribution.tsx` 仅装载参数指定的本地预览模块，提供 React/antd/浮层，不点名任何插件。插件通过注入上下文复用真实组件，没有导入平台内部路径，没有新增依赖或清单行为。
- 预览切换、标签编辑、排序、删除、目标暂停等只改变组件内存；发送、复制、检查连接给出预览反馈，不调用真实能力。下一阶段再按能力层契约接线，不将本稿当作已实现产品流程。

## 核对记录与待审阅项

- 已通过看图能力核对 D `home-dark.png`、`settings-general-dark.png` 以及设计包 `light-002.png` / `dark-002.png`；中性 R1 基线覆盖旧设计包绿色默认主题。
- 独立源码审阅发现并修正：侧栏样式误隐藏收件箱、旧轮消息目标错误、编辑取消保留错误正文、缺少分叉后输入预填、目标清除后无法重新设置；后续复核的待确认删除目标与已删除结果已分离，回退范围按选择的提问计算。
- 本机开发服务器被沙箱 `listen EPERM` 拒绝，未反复重试；没有浏览器亮暗/窄窗截图，不声称视觉审阅通过。由指挥打开上述入口逐张截图，核对默认主态、空态、失败、未连接、Tab/Esc/焦点归还、460/620px 弹窗、580px 窄窗与减少动态。
- 这轮不涉及原生能力；图片/通知/运行恢复均为界面初稿，不能替代真实能力验收。

## 第一轮审阅修正

- 已逐张查看 `device/gal/q1-00-light.png` 至 `q1-14-dark.png` 共 30 张及 `report.tsv`。编号 00 对应持续目标，其余依次为辅助模型、新分支、分支树、任务控制、分叉、消息、图片、收件箱、语言、导航、任务组织、恢复、回退、检索。旧目标入口的 iframe 导致外层正文为空，现改为应用入口直接承载；旧地址仅做跳转兼容。
- 预览控制不再进入应用标题栏或设置操作栏，壳保持完整视口。任务样例补充真实组件读取的 `preview` 字段，内部任务标识不再作为任务名显示。朗读未连接项移入回答“更多”菜单，禁用并说明语音能力未连接；输入器任务控制改为图标下拉。
- 视图、管理标签移入真实工作栏右侧图标操作区；标签输入与创建按钮同行，列表最小行高 40px、细分隔线。对应 Cindy `features/task-tags/TaskTags.tsx` 的紧凑目录密度。
- 共用 `AppModal` 的初始焦点优先可编辑输入、其次主要操作，不再默认落在关闭按钮；设置壳打开时聚焦搜索输入。没有添加强制显示的焦点样式，沿用产品 `:focus-visible`。这两处属于指挥明确授权的共用焦点修复。
- 持续目标的新入口通过应用 HTML 注入 React 开发预处理，由中性承载器读取 `entry` 加载插件自己的纯 JS 模块；没有增加平台对插件的静态依赖。模块缺失、路径不完整或未提供入口时有明确提示，不再返回空白。
- 新一轮亮暗、窄窗、菜单层级与键盘视觉效果仍需指挥浏览器复验；离线构建只证明入口及导入可构建，不作为视觉通过证据。

## 实现 B：产品入口与初稿对照

指挥已通过第二轮 gallery 审阅；以上 gallery 保留为事前设计记录，开头的“待审阅 / 不接能力”仅描述初稿阶段。本轮已逐张查看 `device/gal2/q1-00-light.png` 至 `q1-14-dark.png` 共 30 张。产品实现不导入 gallery，调用真实 RPC、插件 control 与输入器公开端口，不带入样例数据。浏览器和真机交互仍须指挥复验。

| 初稿   | 产品中的入口                                   | 接线与可观察结果                                                                                     |
| ------ | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Q1-01  | 打开任务 → 消息悬浮条 → 更多                   | 最后提问就地编辑；停止等待权威终态、提交历史事务、核对回执后重发；删除更新当前转录                   |
| Q1-02a | 消息更多 → 从这里分叉                          | 预览真实范围和源正文；提问预填草稿，回答不预填                                                       |
| Q1-02b | 任务标题栏右侧 → 分支图标                      | 真实任务族树、当前分支、不可访问项；打开所选任务                                                     |
| Q1-02c | 分叉确认 → 新分支对话                          | 使用真实新任务身份切换工作区与任务后预填，不自动发送                                                 |
| Q1-03  | 提问更多 → 回退到这里                          | 预览、确认、版本校验、替换权威转录；文件恢复明确不可用                                               |
| Q1-04  | 输入器插件工具条 → 持续目标                    | 插件自己的 embedded surface；设置、暂停、继续、清除与真实轮次/用量                                   |
| Q1-05  | 长对话右侧导航轨                               | 复用真实虚拟列表导航；检索命中也定位到同一真实轮次                                                   |
| Q1-06  | 回答更多 → 复制为图片                          | 本地正文预览、仅回答/包含提问、真实标题、保存或复制 PNG；导出时排除外图和附件                        |
| Q1-07  | 输入器 → 任务控制 → 通知与任务控制             | 当前任务通知偏好按版本保存；本轮能力端口缺席时明确未连接                                             |
| Q1-08  | 输入器 → 任务控制 → 恢复中断任务               | 真实中断清单、多选继续、未知接收状态核对；不自动重放                                                 |
| Q1-09  | 侧栏搜索 → 正文检索；或任务控制 → 搜索任务正文 | 工作区范围、本机关键词分页、覆盖不完整提示与命中跳转                                                 |
| Q1-10  | 侧栏任务区 → 收件箱                            | 真实四区、完成、延期、提前取回；已归档项目转向现有归档设置                                           |
| Q1-11  | 任务标题栏右侧 → 任务组织 → 标签 / 视图 / 导航 | 标签目录与关联、颜色、改名、排序、删除预览；列表样式/排序/分组/字段/筛选与贡献导航偏好真实保存并应用 |
| Q1-12  | 设置 → 辅助模型                                | 两个宿主用途的启用、模型顺序、真实检查与用量；输入器“下一步建议”可填入草稿                           |
| Q1-13  | 设置 → 通用 → 语言与区域                       | 显示语言独立偏好、简体中文/英语/跟随系统；本切片字典和安全错误说明，不改回答语言                     |

### 有意偏离与当前限制

- 提示使用中性说明与行内状态，移除初稿中的蓝色提示框；沿用现有设置壳、标题栏、AppModal 与键盘焦点规范。收件箱与普通任务列表互斥，普通列表继续保留工作区创建、改名和删除入口。
- 持续目标走插件公开的 `composer-addon` 弹出 surface，不从插件导入应用内部浮层；在插件自己的内容内承载全部字段，状态通过刷新或操作回执核对。
- 延期采用 360px 确认弹窗，避免侧栏滚动及窄窗导致浮层锚点失效；时间来自本机日历，不用样例时间。
- 分支树按真实父子链接构建；能力层未提供可靠的分支内部位置映射，不显示会误导的“定位分叉处”承诺。历史事务的未知结果保留核对入口，编辑重发失败不再次修改历史。
- 辅助建议目前由用户显式生成，避免自动请求覆盖草稿；返回时按输入器草稿版本和选区核对，已变化则丢弃。自动轮末触发与原生界面全量翻译仍未完成，不冒称整个应用都已英语化；未迁移文案与持续目标界面暂回退简体中文。
- 任务级能力开关仅消费 `RuntimeTaskControlPort`；提供方尚未注入时显示未连接，不以全局插件启停冒充任务开关。没有实现 Q3 拥有的插件侧栏分区原语；本组收件箱是平台通用任务列表视图，无需创建插件分区。
- 文件恢复、在线分享、朗读与语义检索继续按边界禁用并说明。原生菜单、PNG 光栅化和系统剪贴板、真实模型调用及桌面恢复结果需要真机验证。

## R25b · Q1-04 / G02 现行状态（2026-11-29）

用户已决定删除整个「持续目标」功能，覆盖上文 Q1-04 的设计稿、接线说明及预览入口。上文链接与截图仅保留作历史审计记录，不再列为可运行预览或现行验收能力。

现行流程为打开对话后直接输入普通消息，无目标按钮、设置表单、状态条和占位行；普通输入、发送/停止及其他输入扩展沿用既有行为。删除后亮暗输入区见 [R25b-01 初稿](../../../assets/r25b/layout-draft.png)，生成脚本未入库；规格以 [R25b 撤销裁决](../spec.md#r25b--g02-撤销裁决2026-11-29) 为准，实施与限制见 [R25b 回执](../../../slices/r25b.md)。
