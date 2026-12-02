# S2：任务工作面、首次使用、文件与本机任务能力

日期：2026-11-26。状态：第一阶段规格，待指挥审阅；不代表能力已经实现或验收。能力项共三项：C06、C20、C21。

## 1. 范围、依据与现状

本片负责场景 1–8、50–57、68、69、94、101、102、142、143、169，共 24 项。仅本文件是本阶段交付物，不改产品、其他规格、治理配置或依赖，不运行测试、构建、boundary confirm、run check，不提交或推送。实施回执由第二阶段另交，本阶段不创建 slices/s2.md。

权威依据为本 change 的 design.md（特别是口径裁决）、gap-analysis.md §3/§4、cindy-capability-research.md，以及设计包 D：
`<home>/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。
场景来自 D/assets/v6/routes.csv。已用看图能力成对浏览本片 24 个 id 的 light-NNN.png、dark-NNN.png，并查看 narrow-{light,dark}-00/01/02.png；窄窗对应欢迎、开始、待确认，映射核对 D/assets/v6/capture-report.json。采用内存拼图核对结构，没有写入新图。此记录不等于产品截图验收；其余场景的窄窗、长内容与新增失败态需实施阶段补图验证。

交互细节核对 D/assets/v6/{app,shell,overlays,journey-pages,ux6-system-pages,ux6-dialogs}.js；样式以 design.css、ux6.css、meyli.css 的布局语义为准，产品只消费 S1a token，不复制颜色字面量。依赖 S1a 的任务壳挂载点、设置壳注册、集合壳、控件原语与背景合成接口；其正式名称以 slices/s1-interfaces.md 为准，当前文件尚未存在，不另造替代接口。

### 1.1 可复核的代码依据

以下路径相对仓根；“拟新增”接口和文件在后文明确标示，不把建议当现状：

| 证据                                                                                           | 已确认事实及对本片的约束                                                                                                             |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| packages/topos-host/src/control.ts                                                             | 有 session.create/archive/replay 与 workspace.rename，尚无任务 rename/import/export 注册；注册文件由 S1 集成。                       |
| packages/topos-host/src/session-logs.ts：firstUserTextOf、titledSessions                       | 标题取首条用户消息，限 200 字符；插件 presentation.title 有现成优先分支；不能为改名改原始消息。                                      |
| packages/topos-host/src/session-list.ts：listHostSessions、withCurrentSessionStatus            | 历史与内存合并，按工作区收口，过滤派生/隐藏会话，并覆以当前 phase/run/statusRevision；无工作区参数不等于已经完整遍历所有历史工作区。 |
| packages/topos-host/src/archived-tasks.ts、archived-sessions.ts                                | 归档是标记；归档列表标题另从首条用户消息读取；drop 为可选能力，删除不删除原文件。前者的实现所有权属于 S8。                           |
| packages/topos-host/src/session-table.ts、types.ts                                             | phase 为 idle/running/queued/needs-input/error；状态变更递增 statusRevision；idle 本身不能证明成功。                                 |
| packages/topos-app/src/features/conversation/model/session.ts                                  | UI 另有 runOutcome=failed/stopped，不能只看 phase 判终态。                                                                           |
| packages/topos-app/src/app/composition/SessionProgressNotifications.tsx、notify-policy.ts      | 已有应用内进度卡与后台系统通知判据；通知按跃迁、前台不发、首次加载不补发。                                                           |
| packages/topos-app/src/app/composition/{ConversationInspector.tsx,use-session-files.ts}        | 有互斥预览、通用文件来源 owner、插件贡献面、关闭后保留与 inert；不能退回硬编码来源或一次点击开两份正文。                             |
| packages/topos-app/src/app/onboarding/{Onboarding.tsx,onboarding-steps.ts}                     | 引导从真实称呼/工作区/可用默认模型推导；只有称呼允许持久化跳过；模型表单复用已有模型中心。                                           |
| packages/topos-plugin-artifact/src/surface/library/{ui/AppLibrary.tsx,data/library-service.ts} | 文件集合归插件；已有检索、预览、定位、添加到任务与工作区参数；列表上限不是完整文件总数。                                             |
| packages/topos-core/src/{scope/home.ts,composition/process.ts,store/types.ts}                  | 四层作用域，存储分 EventStore/BlobStore/DocStore；DocStore 原子写且可选 runExclusive；EventStore 没有多会话事务发布 API。            |
| packages/topos-core/src/session/{log.ts,fork-rebase.ts,types.ts}                               | forkSession 复制独立种子并重排绝对序号；不是跨用户/跨工作区导入器；会话含物化摘要、封印与扩展事实，不能任意改 ID 后原样追加。        |
| packages/topos-host/src/desktop-config.ts                                                      | 既有桌面偏好文件属于 S7；本片新增设置采用独立专责模块，不并行修改该公共文件。                                                        |

### 1.2 Cindy 对标的边界

Cindy 路径相对 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`：

- `main/localDb/ipc/sessions.ts:renameSessionTitlesInDb`：预览标题元数据修改，校验 expectedCurrentTitle/expectedUpdatedAt；`renderer/features/cc-agent/lib/sessionDisplayTitle.ts` 提供集中显示投影。采用其“显示元数据与消息分离、变更前置条件”机制，不复制其内部默认标题哨兵、业务分组特判。
- `main/agent-island/state.ts`：产品状态在主进程归约，含交互/终态/可见性与代际；`MacAgentIslandNativeHost.ts` 通过独立原生进程承载；`displayConfig.ts` 有显示器策略。采用单一状态投影与不抢焦点，本轮不复制 Swift helper、音效或浮窗直接授权。
- `main/session-import/{types,executor,writer}.ts`：适配器拥有来源读取/校验；执行器逐项检查取消、写消息、验证后 unhide，零消息失败；原资料不修改。采用“预览、隐藏准备、校验、发布、失败不留半任务”语义。
- 按 design.md 的明确裁决，Topos **仅导入自己导出的版本化 JSON**；不实现 Cindy 的其他工具扫描、原生引擎续做、来源目录探测。不能把 Cindy 的 SQLite 事务当作 Topos 已有能力。

## 2. 场景清单与设计偏离

实现路径均为仓根相对路径；“新增”为计划文件。组合层组件消费 S1a 任务壳；全局路由/导航/设置注册由 S1 挂载。

| id  | 场景 → 实现页面/组件                                                                                                | 相对 v6 的偏离或保留要求                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | app/composition/Launchpad.tsx + features/conversation/ui/composer/AppComposer.tsx（均在 packages/topos-app/src 下） | 保留输入居中、上下文与建议层级；建议只填入草稿，不伪造任务结果或已连接能力；品牌资产由 S1 提供。                              |
| 2   | ConversationWorkspace.tsx + features/conversation/ui/transcript/AppTranscript.tsx                                   | 三档信息密度；沿用真实转录与队列，不搬示例回答。                                                                              |
| 3   | 同上 + features/conversation/model/run-phase.ts                                                                     | 不用折叠隐藏正在执行动作；停止只走既有取消链。                                                                                |
| 4   | features/conversation/ui/requests/RequestCard.tsx + ConversationWorkspace.tsx                                       | 保留真实队头审批、授权作用域与请求身份；删示例路径/权限。                                                                     |
| 5   | AppTranscript.tsx + 既有失败重试入口                                                                                | 原因来自实际错误，保留输入；不把重试做成新建重复任务。                                                                        |
| 6   | ConversationInspector.tsx + 既有 FilePreviewPane                                                                    | 同一文件正文只出现一份；文件名、大小与预览来自来源。                                                                          |
| 7   | ConversationInspector.tsx + 既有工作区文件浏览端口                                                                  | 局部滚动、定位真实文件；不预置图稿文件树。                                                                                    |
| 8   | ConversationInspector.tsx 的空工作面                                                                                | 可添加面仅来自已装配贡献；删无提供者的终端等样本入口。                                                                        |
| 50  | app/onboarding/Welcome.tsx（新增）+ Onboarding.tsx                                                                  | 使用 S1 品牌/角色资源；“角色”仅为展示，不新增账户、权限、可执行人格或模型。设计图册“查看品牌”不进入产品。                     |
| 51  | app/onboarding/Onboarding.tsx 的工作区步骤                                                                          | 真实选目录和创建；示例路径改为未选择；保留现有目录创建语义，取消选择不创建工作区。                                            |
| 52  | Onboarding.tsx 的模型步骤，消费 S3 公共入口                                                                         | 删除“仅演示”文案；实际保存与可用性检查走 S3，不重复维护来源表单。                                                             |
| 53  | app/onboarding/OnboardingReady.tsx（新增）                                                                          | 展示实际工作区/模型；只有真实前置满足才称准备就绪，不把表单填写当连接成功。                                                   |
| 54  | Launchpad.tsx 首次空态                                                                                              | 无样本任务；建议可编辑、仅预填；没有模型时转 55。                                                                             |
| 55  | Launchpad.tsx 缺模型态                                                                                              | 保留草稿与配置入口；不能发送，指向真实 S3 模型设置；与首次引导缺模型判据共用。                                                |
| 56  | features/workspaces/ui/WorkspaceCenter.tsx（新增）                                                                  | 依赖 S1a 集合壳；真实清单/名称/当前选择；无统计来源则不展示任务数，不复制卡片样本。                                           |
| 57  | packages/topos-plugin-artifact/src/surface/library/ui/AppLibrary.tsx                                                | 依赖 S1a 集合壳；保持插件 surface 贡献。原型“全部文件”不能假称全磁盘：显示当前查询范围/截断；直接文件操作只在来源支持时存在。 |
| 68  | AppTranscript.tsx + 既有停止结果投影                                                                                | stopped 与 failed 分开；不显示自动成功徽标，不丢停止前输出与输入。                                                            |
| 69  | app/composition/ConversationMonitor.tsx                                                                             | 真实执行记录、聚合摘要与证据展开；无工具时明确空态，不制造进度或耗时。                                                        |
| 94  | RequestCard.tsx + ConversationWorkspace.tsx                                                                         | 依赖 S1a 背景合成接口、S7 壁纸/减少透明状态；确认浮层需独立实底，工作纸只绘制一次。                                           |
| 101 | features/conversation/ui/tasks/TaskRenameDialog.tsx（新增）                                                         | 使用真实标题并写元数据；不改用户事件，保存中/冲突/失败保留输入。                                                              |
| 102 | app/composition/ConversationOverlays.tsx + 既有归档操作                                                             | 只归档、不永久删除；运行/待确认按既有停止与归档契约处理，不跳过执行链；归档服务由 S8 维护。                                   |
| 142 | features/conversation/ui/tasks/TaskIslandSettings.tsx、TaskIsland.tsx（新增）                                       | 替换两张静态示例卡为真实状态/无活动空态；首期独立 Tauri 小窗，批准操作返回原任务。                                            |
| 143 | features/conversation/ui/tasks/TaskImportSettings.tsx（新增）                                                       | 按口径裁决选择真实 Topos JSON；不扫描第三方历史，不用固定数量。                                                               |
| 169 | features/conversation/ui/tasks/TaskImportPreview.tsx（新增）                                                        | 真实来源/任务/附件/目标范围与独立副本预览；没有附件就明确未包含，不伪造成功。                                                 |

表内未写包前缀的 app/features 路径均位于 packages/topos-app/src；Conversation*.tsx 位于其 app/composition。所有主题、滚动与焦点行为仍需实施验收，不因“布局保留”免验。

## 3. 共有用户流程与状态

### 3.1 任务、首次使用与文件

- 任务 identity 始终由当前用户、workspaceId、sessionId 组成；运行再带 runId。切工作区清除旧选择与未完成读取的落点，不把旧结果刷进新工作区；草稿按既有作用域保留。
- 运行状态必须穷举 queued/running/needs-input/idle/error，加上明确终态 failed/stopped；未运行 idle 不叫完成。审批、停止、失败重试、流式续接、队列和附件引用保持既有公开链，不为重排 UI 更换语义。
- 首次流程为欢迎→真实缺项配置→真实摘要→任务输入。继续配置由持久事实推进；退出引导仅退出当前展示，不能伪造已完成标记或放行发送。允许查看空工作面，执行仍要求实际工作区与可用模型。与既有强制缺项引导的壳门禁调整交 S1 接线，见待裁决。
- 称呼及跳过仍用既有 displayName/nameSkipped，由 S7 拥有偏好持久化；欢迎不添加独立角色实体。工作区用既有 create/select/rename，模型完全消费 S3。加载中、读取失败与真实空清单分别呈现。
- 文件页由插件拥有；平台只消费通用文件来源与贡献挂载，不写插件标识。过滤/预览保留 owner、文件 id 与工作区；切来源取消旧读取。无提供者时说明不可用，工作区目录浏览仍由其既有端口独立提供。
- 57 的“全部”仅表示当前能力可查询范围内的全部；名称搜索若只是已加载集合过滤须明示范围，不编造全局总量。文件已移动/读取失败可重试或定位；没有来源能力不摆无响应操作。

### 3.2 布局、键盘、材质与新增状态设计

依赖 S1a 的控件、集合壳、焦点/浮层原语及 token；不自制一套模态/标签/背景机制。窄窗采用单主工作面切换，不能同时挤压对话和文件正文；输入坞与关键确认可达。Esc 只处理最上层，关闭归还触发点；隐藏保留层 inert，Tab 不进入。列表同名对象用工作区名称/位置区分，不靠颜色。

对话、文件面与监控共享单一背景合成祖先；预览正文互斥，关闭不重置保留的插件贡献状态。浮层实底，图片主题的输入坞沿用既有特例。亮/暗、图片背景、系统减少透明/高对比、减少动态均消费 S1/S7 状态。

现有 48 张本片亮暗图是主流程事前视觉依据；导入校验失败/取消/恢复、改名冲突、浮窗断线/屏幕移除不在默认成功图内。实施前必须补这些状态的亮暗初稿和点击前/过渡中/完成三帧，再实现对应 UI；本阶段不伪称已补图。减少动态时用静态边界、文字/图形状态代替位移，不能只将时长归零。

## 4. C06：任务重命名

### 4.1 数据、owner、存储与优先级

owner：宿主任务展示元数据；界面仅为调用方，运行时事件协议不加“改名”事实。作用域：当前用户下的工作区/会话，改名不归属某次运行。

拟新增 TaskMetadataV1：
`{schemaVersion:1, title:string, revision:number, updatedAt:number}`。
存于 workspace.scope.paths.sessions 下该会话的 task-metadata.json，通过 workspace.process.docs 读写，参照 session-summon.ts 取得受校验路径，不由插件或 UI 拼接。无文档表示未手动命名，revision 对调用方视为 0。title trim 后为 1–200 个 Unicode 码点，不含换行/NUL/控制字符；同名允许，空名不代表“恢复默认”。恢复默认不在本轮增设。

建议标题优先级：用户手动标题 > 已装配 presentation.title > 首条用户文本 > 产品默认未命名。保留 presentation 的 hidden、通知等所有其他字段，不反向修改插件元数据。集中为 task-title.ts 一处投影，供活跃列表、归档列表、搜索、任务头、通知与浮窗使用；UI 不再从转录覆盖显式 title。优先级属待裁决 P1。

DocStore.runExclusive 可用时将读 revision→校验→原子写包在同一临界区；不能把 DocStore.write 误当 CAS。不支持跨进程互斥时明确按单宿主写者约束降级，拒绝启动第二个写者，不承诺多写者冲突保护。

### 4.2 入口、接口与状态机

入口：任务菜单“重命名”→101；另在任务头复用同一动作，不另设编辑实现。拟宿主接口 `session.rename({workspaceId,sessionId,title,expectedRevision}) → {title,revision,updatedAt}`。当前用户只从宿主身份取，不接受客户端指定 userId。校验目标实际存在且非隐藏派生任务。

状态：closed→editing→saving→saved/failed/conflict。Esc/取消在提交前不写盘；saving 禁重复提交。冲突返回当前标题/版本，保留输入并让用户核对重试；断线后读取当前版本，不能盲目覆盖。磁盘满、权限不足或文档损坏不回成功；已有有效标题保持，损坏元数据给可恢复提示且不重写正文。进程崩溃后读到旧完整文档或新完整文档，不会半写；改名不更改创建/最近输入时刻与排序。

写成功后由 S1 集成通用清单失效通知并重读；多窗口、未打开会话与归档清单都得到同一投影，不向所有窗口广播会话正文。删除元数据随会话永久删除由 S8 同步处理，归档/恢复保留标题。

### 4.3 缺席、协作与验收

旧宿主无 rename 方法时动作显示不可用并说明需更新，不退回改第一条消息。旧任务无元数据按原规则显示，无迁移重写。S8 接入 title reader 到 archived-tasks.ts；S1 负责 RPC/DTO/失效广播登记及全局搜索接入，S2 提供实现和字段清单；S9 用量任务标题消费同一 reader。

行为验收（实施阶段执行）：

1. 公开 RPC 改名后，不 attach 正文也能读到新标题；重启后活跃/归档/恢复/搜索均一致。
2. 第一条消息、全部事件字节、runId、createdAt 与排序不变；改名不启动模型、不新增运行。
3. 两工作区同 sessionId 或两个同名任务不串写；不存在、越界、派生目标与非法标题拒收。
4. 两写者使用同 expectedRevision，仅一份成功；冲突不静默吞掉用户输入；同值保存不制造新版本。
5. 写失败/响应丢失/崩溃后从磁盘读回确定结果；取消不落盘；插件展示字段保留、手动标题优先策略可被用例区分。
6. 关键变异：去掉 workspaceId 收口或手动标题读取，相关作用域/重启用例必须失败；不以界面文案断言代替。

## 5. C20：任务状态浮窗

> **已撤销（R39，2026-12-01）**：用户确认整个删除任务浮窗，任务进度只在主窗口侧栏与对话中查看。本节保留为历史记录，不再作为实现依据；删除清单见 [R39 回执](../../slices/r39.md)。

### 5.1 数据、归属、作用域与持久化

owner：宿主聚合和状态归约；桌面薄壳仅窗口/显示器/焦点；app 渲染可访问 UI。聚合当前用户所有已知工作区的可见非派生任务，不仅 selectedWorkspace；不得跨用户。不能靠无参 session.list 的当前实现假定全量历史已加载，应显式遍历工作区并按现有 listHostSessions 收口；单工作区不可读需报告不完整而非归零。

拟 TaskStatusSnapshot：
`{epoch:string, revision:number, connected:boolean, incompleteWorkspaceIds:string[], items:TaskStatusItem[]}`。
Item 为 `{workspaceId,sessionId,title?,phase,runId?,runOutcome?,statusRevision,attentionId?,terminalAt?}`；phase 全集使用既有枚举。无 pending 请求正文、原始工具参数或会话文本。attentionId 由宿主代际生成，用于一次跃迁只提醒一次。runOutcome 补齐为明确终态 completed/failed/stopped，缺席代表无法确认，不由 idle 猜测。

拟独立用户级 TaskIslandPreferencesV1：
`{schemaVersion:1, enabled:boolean, position:'top'|'bottom-right', display:'main'|{id:string}}`，默认关闭、顶部、主屏。通过用户作用域路径与 ProcessContext.docs 保存到 task-island/preferences.json，宿主负责派生，不写 S7 的 desktop-config.ts；屏幕 id 来自壳真实枚举。位置偏好不含任务内容，不存任意窗口像素坐标。

活动状态、断线状态与提醒去重账本在宿主内存；只有偏好持久化。epoch 每宿主启动更新，revision 在同代单调；终态从实际状态帧/run.settled 归约，客户端重连先接受完整快照，旧 epoch/旧 revision 不覆盖新数据。

### 5.2 状态机与通知规则

- 未启用→关闭；启用且无活动→真实空态（设置页），小窗不占位；queued/running→活动；needs-input→待确认；明确 completed/failed/stopped→终态。
- idle 且无本代活动/终态事实→安静状态，不补发历史完成；首次连接仅建立基线，失败历史也不一拥而上。
- 待确认优先，其次失败提醒、执行/排队；同档按真实状态变更顺序稳定排序。多任务以计数+可操作列表呈现，不每项弹独立窗口；不能折叠隐藏关键待确认。
- 建议完成/停止短暂显示 5 秒后退出；失败保持至查看/关闭或下一轮，待确认保持至状态改变。计时只是 UI 保留策略，不改运行事实；时长为本片建议，非照抄 Cindy 全部参数。
- “查看/处理”带 workspaceId+sessionId 返回主窗原任务，显式点击才激活；待确认不在浮窗直接批准，仍走原审批卡与权限边界。任务已删除时刷新列表并说明不能打开。
- 启用且浮窗实际健康时，运行/待确认/完成反馈由浮窗承载，避免同一跃迁重复应用内卡或系统通知；失败仍保留一次系统通知，遵守前台不发和总通知开关。浮窗创建失败/断线则恢复既有通知通道，设置页明确当前不可用。用户关闭当前浮窗只抑制当前 attentionId，不取消任务或永久改开关。
- 断线→明确离线状态，停止宣称旧快照仍实时，禁止处理过期请求；重连以宿主快照替换。关闭应用/宿主崩溃不得把“未连接”映射成全部任务完成。

### 5.3 窗口、失败、降级与接口

拟宿主接口 `task-status.snapshot`、`task-status.subscribe`、`task-island.preferences.get/set`；方法名待 S1 登记，所有读写限定当前身份。S2 新模块导出实现，S1 挂载。主窗列表、浮窗和通知共用归约规则；thin shell 不扫描日志、不根据窗口标题推导状态。

依赖 S1a 任务壳挂载点与通用窗口桥；S2 新建 Rust task_island.rs，lib.rs 注册交 S1。单独小窗不抢焦点、只在用户点击时返回任务，不附带权限批准接口；不新开未验证远程 webview。定位壳真实可用区域（含菜单栏/任务栏和 DPI），屏幕拔出回退主屏并夹紧可见区域；多屏只显示一份。macOS 原生材质与 Windows 实色沿用 S1/S7 策略。

壳不支持独立窗、无显示器信息或权限/创建失败：保留主窗状态/系统通知，142 显示真实不可用，不造一个“已启用”成功态。偏好保存成功与窗口实际健康分别表示。S7 隐私遮罩必须覆盖此窗；未接通遮罩前不得启用独立窗，这一窗口清单/遮罩桥由 S1/S7 汇聚。

行为验收：

1. 两工作区同时运行/待确认都进入同一快照；不可读工作区产生不完整标记；切当前工作区不丢另一任务。
2. queued/running/needs-input、成功、失败、停止、从未运行 idle 逐项区分；停止不触发失败通知。
3. 同 epoch 重复/乱序快照不重复提醒；重连/宿主重启不补发旧终态；主窗与浮窗状态一致。
4. 返回原任务携带正确工作区；过期请求不能批准，点击只导航；关闭浮窗不停止运行。
5. 浮窗不可用后系统通知回退，总开关与前台抑制仍成立；失败通知每跃迁最多一次。
6. 多显示器、拔屏、缩放、失焦/激活、隐私屏、减少透明/动态是真机验收；自动化不以颜色或文案证明正确。
7. 关键变异：将 idle 一律判完成、移除 revision 检查或跨工作区聚合，各有针对性用例失败。

## 6. C21：Topos 任务文件导出、导入与预览

### 6.1 格式与保真边界（建议方案，待 P2 裁决）

当前未确认存在任务文件导出器；因此必须同时提供真实导出入口，不能只实现一个没有来源的导入器。建议首期定义“可继续对话的历史快照”，不是运行进程/旧权限/插件数据库的复制。选择此方案需指挥批准；原样事件保真恢复是另一方案，不能在实现时悄悄互换。

拟格式 ToposTaskFileV1（UTF-8 JSON）：

```ts
interface ToposTaskFileV1 {
  format: 'topos-task';
  version: { major: 1; minor: number };
  protocol: { major: number; minor: number };
  exportedAt: number;
  tasks: Array<{
    key: string;
    title?: string;
    origin: { workspaceId: string; sessionId: string };
    messages: Array<{
      key: string;
      role: 'user' | 'assistant';
      text: string;
      at?: number;
      attachments?: Array<{ blobKey: string; mediaType?: string }>;
    }>;
    evidence: Array<{ key: string; text: string; at?: number }>;
  }>;
  blobs: Array<{
    key: string;
    sha256: string;
    bytes: number;
    mediaType?: string;
    base64?: string;
  }>;
}
```

这里的 1 是新文件格式版本提案，不是原型版本样本。protocol.major 必须等于当前公开协议主版本；文件格式主版本和协议主版本分别校验，不互相代替。次版本允许未知可选字段；未知消息 role/必需语义仍拒收，不盲目 cast。

导出只从持久化用户/助手记录及已记录的 UI/模型物化事实构造快照，不从 DOM 抓取，不现场重新调用插件来补历史。工具过程转为 evidence 的静态记录；引用找不到已持久化呈现则明确“不支持导出该记录”，不编造、不静默丢失。evidence 不是可执行 tool call，导入后作为带出处的只读证据显示；除非用户后续明确引用，不自动混入模型请求。消息正文进入模型必须先成为 user.message/assistant.message 持久事件，遵守“模型可见即已记录”。

不导出密钥、宿主配置、旧授权、请求队列、运行锁、可执行插件配置、原绝对文件路径或活动进程；正文用户自行输入的敏感信息无法保证自动清除，导出前明确文件含历史正文。附件可选内嵌；未内嵌则保留清单并在预览列缺失数，绝不根据文件里路径/URL去读本机或联网补齐。插件自有文件只能通过已声明公开文件来源读取；不允许平台点名插件或读其 dataDir。

建议限制：输入文件 ≤32 MiB、≤100 个任务、每任务≤10,000 条消息、JSON 深度≤32、单附件≤8 MiB、全部解码附件≤24 MiB；导出同限，超限提示缩小选择，不截断冒充完整。以上是待评审工程阈值，不是产品测得容量。导出前验证完整记录边界；仍运行、排队、待确认任务先提示结束后再导出，不强行停止。空任务不导出。

### 6.2 owner、作用域、存储与身份

owner：宿主拥有格式、预览、校验、事务与导出；桌面壳只提供文件选择/保存的本机端口，app 渲染。不是文件集合插件承担任务日志导入。目标永远是确认时选定的当前用户+明确 workspaceId；来源身份仅是出处，绝不采用来源 userId/工作目录作为写入位置。

拟 ImportPreview：
`{previewId,digest,targetWorkspaceId,expiresAt,tasks:[{key,title?,messageCount,evidenceCount,includedBytes,missingAttachmentCount,issues:[]}],limits}`。
拟 ImportJob：
`{jobId,revision,status,targetWorkspaceId,items:[{key,targetSessionId?,state,errorCode?}],counts}`；
state 为 pending/validating/writing/verifying/committed/failed/cancelled，status 为 preparing/running/completed/partial/failed/cancelling/cancelled/recovering。计数来自真正处理的条目，不按时间假造百分比。

预览是绑定用户、目标工作区、输入 SHA-256 的短期能力令牌，建议有效 15 分钟；选择文件立即读取不可变输入副本并校验大小，确认时复验令牌和目标仍可写。切工作区、换用户、换文件或过期必须重新预览，不把晚到响应落到当前新工作区。

持久化均走既有三面存储：输入字节/附件经 BlobStore；小型预览索引与作业账本经当前用户作用域 DocStore（task-import/previews/<id>.json、jobs/<id>.json）；元数据走 C06 reader/writer；成功消息经目标 EventStore/SessionLog。新 sessionId、消息/inputId 等由宿主生成，源 key→目标 ID 映射存账本；新任务从 idle 开始，没有旧 runId，不迁移运行状态。来源工作区不存在仍可查看/继续快照，不触碰来源目录。

没有旧运行可续，因此不存在“把源 runId 填回新运行”；后续发送生成全新 runId，引用映射只按 schema 的结构化引用字段处理，不对正文作全局字符串替换。内嵌附件校验 SHA-256 和长度后 put，事件写入其返回 locator，不能从 locator 推导路径。未包含附件显示不可用，并在继续对话前让用户移除/补充该附件，不能向模型提供失效引用。

### 6.3 真实入口与状态机

- 任务菜单“导出任务文件”（与101同一菜单机制）→选择包含附件与否→本机保存；取消保存不生成目标文件，已存在文件需要系统覆盖确认；失败不留下可误认成功的半文件。保存桥与 S9 的通用文件导出端口对齐，但文件格式 owner 留在 S2。
- 设置→任务导入（143）→选择文件→reading/validating→preview（169）→勾选任务/核对附件与目标→confirm→running→results。未知主版本、无效 JSON、哈希错误、空消息、重复 key、未支持消息结构在写入前明确拒收；非法来源路径不产生磁盘读取。
- 同名、同源重导均创建独立副本；不按标题去重，不覆盖既有会话。一次确认使用稳定 jobId；响应丢失重试同 jobId 只读结果，不再创建第二份。用户另发起一次导入才生成新的副本。
- 原子性以“单任务”为单位，批量允许部分成功，结果逐项列明；不宣称整文件 all-or-nothing。每项：登记准备账本→生成隐藏目标→写事件/证据/附件引用→用真实回放路径验证→持久提交→发布到列表。已提交项不因取消后续项而删除。
- 取消读取/预览仅释放该预览；运行取消在每个写入与发布边界检查。发布前取消回滚当前半任务，发布后取消保留已提交副本并明确数量；取消与发布竞争以持久提交记录为唯一线性化点。
- 崩溃后先恢复账本再发布可见清单：未提交项不执行模型、不进普通列表/搜索/归档；可重试验证或回滚。已提交项即使响应丢失仍保留原 ID，不能重复追加。回滚清理失败留 recoverable 记录与重试入口，不声称已清除。
- BlobStore 为内容寻址，取消不得直接删除共享 blob；新无引用对象交 S8 的通用存储清单/回收政策处理，不为导入去删别的会话对象。

### 6.4 当前存储缺口与实施门槛

EventStore 支持 append/read 和可选 drop，DocStore 支持原子单文档及可选 runExclusive，但未见“隐藏会话→原子发布”契约。Cindy 用 SQL hidden/unhide 事务，不能照搬。仅在 session.list 过滤 pending 也不足：CLI、统计、搜索及插件公开会话读取可能看到半流。

因此拟提出平台中性的“准备/提交会话种子”公开端口，由组合根装配、所有会话枚举/读取共同遵守可见性；消费者是本次导入与既有 fork 独立副本路径。具体类型、存储实现与 owner 先由指挥/S1 裁决，S2 不自行修改 core 或绕过接缝 rename 目录；未冻结前 C21 写入实现阻塞，预览与导出可独立推进。端口必须保证：

1. prepare 期间普通读取/枚举不可见；commit 前验证消息/引用完整；commit 的持久记录是唯一发布点。
2. 已有目标绝不覆盖，取消/崩溃可恢复且重复 commit 幂等；能力缺席即只读预览/导出，不回成功。
3. 所有读者覆盖相同可见性契约，不能只照顾桌面列表；不改变正常会话/插件作用域规则。
4. 不新增“平台认识具体插件”的导入适配器，不借此改守卫或扩展通用运行时业务知识。

### 6.5 缺席、跨片接口与验收

S1：通用文件选择/保存桥、RPC 注册、设置挂载与原子发布端口裁决；S3：导入副本继续发送时选择本机现有模型，不自动复活文件内来源；S8：正在导入的 staging 排除清理、作业恢复协调、无引用对象回收；S9：用量不能把导入的历史快照记为本机实际消耗，新运行才记账。可选文件来源缺席时仍能导入纯文本，缺失附件明确呈现。

拟宿主操作：task.export、task-import.preview/commit/status/cancel/discard；名字由 S1 统一登记。commit 只接 previewId、选中 key 与稳定 requestId，不再接任意路径/原始 JSON；status/cancel 校验作业 owner，不能跨用户控制。外部来源、远程共享任务导入只显示未连接/不支持，不虚构远程服务。

行为验收：

1. 从真实本机任务导出→预览→确认→产生独立副本→重启仍在→读取历史→发送新消息；原任务日志与附件内容不变，新运行用新 runId。
2. 同名/同源两次独立导入得到不同 sessionId；同 jobId 在响应丢失后重试不重复；全部 ID 映射不修改正文中的相同字符串。
3. 主版本不匹配、损坏 JSON、超限、空任务、重复 key、附件摘要不符均不落半任务；合法同主版本可选字段扩展可读。
4. A 工作区预览后切 B 或换用户，旧确认被拒；文件内容变化不会改变已确认输入副本；目标删除/只读/磁盘满均保留原数据与失败回执。
5. 写入、验证、commit 前后分别注入取消/崩溃；普通桌面/CLI/统计读者均看不到半流；提交后的重试只恢复结果，不再复制。
6. 某任务失败不删除其他已成功项；回滚失败仍能找回作业；共享 blob 不被取消误删。
7. 文件未包含附件、文件来源缺席、旧模型不可用有真实降级；导入不触发网络补图、旧权限批准、工具执行或旧队列恢复。
8. 静态工具证据可读但不可执行；导入的模型可见历史确实先落事件，后续请求可从新日志重建；不把 UI 拼出的文本偷偷塞模型。
9. 关键变异：跳过版本校验、目标工作区校验、commit 可见性或作业幂等，各有用例失败；记录红例数并逐字节还原。

## 7. 有序实现计划（第二阶段，当前不执行）

下列新增文件均为计划，所有源文件有效代码≤500行；测试 import 走 @/。每个核心能力先 Red，再最小 Green，Refactor 只整理本次逻辑，最后 Wire 到实际入口。静态布局不新增镜像文案/CSS测试。公共注册与类型只能由相应 owner 合入。

| 顺序 | 阶段与交付                                                                | 拟改/新增文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 冻结 P1–P4 与跨片 DTO；读合入的 S1a 接口；补新增失败态事前初稿            | 本 spec 后续按裁决更新；初稿只在实施授权后写入本 change 的 S2 资产目录。                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2    | C06 Red：元数据重启、作用域、冲突与正文不变                               | 新增 packages/topos-host/test/task-metadata.test.ts、test/task-title.test.ts；复用 test/session-list-workspace-scope.test.ts。                                                                                                                                                                                                                                                                                                                                                                |
| 3    | C06 Green→Refactor                                                        | 新增 packages/topos-host/src/task-metadata.ts、task-title.ts、task-rename-rpc.ts；修改 src/session-logs.ts、session-list.ts 的标题接入；不改原始日志协议。                                                                                                                                                                                                                                                                                                                                    |
| 4    | C06 Wire：真实菜单/头部、保存失败与刷新                                   | 新增 app features/conversation/ui/tasks/TaskRenameDialog.tsx、model/task-metadata.ts；修改 ConversationOverlays.tsx、ConversationWorkspace.tsx；给 S1 RPC/DTO 注册清单、S8 归档标题 reader 接线请求。                                                                                                                                                                                                                                                                                         |
| 5    | 任务工作面、引导、工作区、文件页 Green→Wire；核心流程优先复用既有行为用例 | 改 app/composition/Launchpad.tsx、ConversationInspector.tsx、ConversationMonitor.tsx、ConversationWorkspace.tsx，features/conversation/ui/{composer/AppComposer,transcript/AppTranscript,requests/RequestCard}.tsx 及局部样式；改 app/onboarding/{Onboarding.tsx,onboarding-steps.ts,onboarding.module.css}；新增 Welcome.tsx、OnboardingReady.tsx、features/workspaces/ui/WorkspaceCenter.tsx；改 packages/topos-plugin-artifact/src/surface/library/ui/AppLibrary.tsx 及所属样式/视图模型。 |
| 6    | C20 Red：统一状态归约、终态、通知路由、乱序/重连                          | 新增 host/test/task-status-projection.test.ts、task-status-rpc.test.ts；新增 app/test/features/conversation/model/task-island.test.ts；复用既有通知行为用例，避免断言文案。                                                                                                                                                                                                                                                                                                                   |
| 7    | C20 Green→Refactor                                                        | 新增 host/src/task-status-projection.ts、task-status-rpc.ts、task-island-preferences.ts；修改 host/src/session-table.ts 时仅提供终态/代际事实，不搬 UI；新归约函数供列表/通知复用。                                                                                                                                                                                                                                                                                                           |
| 8    | C20 Wire：142/独立窗口/隐私/通知回退                                      | 新增 app features/conversation/ui/tasks/{TaskIsland,TaskIslandSettings}.tsx 与局部样式；新增 desktop/src-tauri/src/task_island.rs；修改 app/composition/{SessionProgressNotifications.tsx,notify-policy.ts}，窗口桥/入口/注册补丁交 S1；隐私窗口登记交 S7。                                                                                                                                                                                                                                   |
| 9    | C21 Red：格式往返、版本/限额/附件/作用域/取消/幂等/崩溃/不可见            | 新增 host/test/task-file.test.ts、task-export.test.ts、task-import-preview.test.ts、task-import-job.test.ts；提交发布端口的跨读者契约用例由 owner 实现；模型传输在公开边界替换。                                                                                                                                                                                                                                                                                                              |
| 10   | C21 Green→Refactor：先导出/只读预览，后经批准端口写入                     | 新增 host/src/task-file.ts、task-file-validation.ts、task-export.ts、task-import-preview.ts、task-import-job.ts、task-import-recovery.ts、task-import-rpc.ts；公共存储端口未批准前不写 core，不落写入半成品。                                                                                                                                                                                                                                                                                 |
| 11   | C21 Wire：143/169、任务导出菜单与结果                                     | 新增 app features/conversation/ui/tasks/{TaskImportSettings,TaskImportPreview,TaskImportResult}.tsx、model/task-import.ts；修改 ConversationOverlays.tsx 导出入口；S1 接 RPC/设置与文件桥，S8 接 staging 清理排除与恢复顺序。                                                                                                                                                                                                                                                                 |
| 12   | 受影响验证、变异、真机回执与汇聚                                          | 仅跑下面限定命令；实施阶段新增 slices/s2.md 回执，列逐场景结果、未完成项、接口、命令输出和真机风险；全量联调交指挥。                                                                                                                                                                                                                                                                                                                                                                          |

### 7.1 不碰的文件与依赖

不修改 lockfile、依赖、守卫、Sumi 配置或生成 skill；不修改 S1 独占的 shared/theme、topos-ui/src/shared、app/shell、app/routing、AppSettings.tsx、settings-nav.ts、WorkspaceRoutes.tsx、app-state.ts、host/control.ts、host/main.ts、desktop/lib.rs。共享 DTO 的实际源码路径由 S1 定，S2 提交字段清单供其接入，不另抄类型。

不修改 S3 的 features/models 或模型存储；不修改 S7 的 preferences/security、desktop-config.ts、系统偏好与背景 owner；不修改 S8 的 archived-tasks.ts/archived-sessions.ts 或归档/存储扫描算法；不修改 S9 的诊断、用量和版本模块。任务文件不是诊断包，不串改其格式。

现有 session-*.ts 的本片计划修改清单仅 session-logs.ts、session-list.ts、session-table.ts。session-frames.ts、session-submit-rpc.ts、session-lock.ts、session-summon.ts、session-pools.ts 等只读复用；若实际需要扩范围须先列出原因并与 owner 对齐。topos-core/src 仅作为证据，不在本片自行实施公共存储契约。

### 7.2 后续验证选择与本阶段回执

实施后按实际落地文件选择，例如：

- `pnpm --filter @topos/host exec vitest run test/task-metadata.test.ts test/task-title.test.ts test/session-list-workspace-scope.test.ts`；C20/C21 分别只追加本表对应测试文件。
- `pnpm --filter @topos/app exec vitest run test/features/conversation/model/task-island.test.ts`；复用通知/会话受影响用例须先确认实际文件，不引用不存在的“已通过”结果。
- 受影响包分别运行 `pnpm --filter @topos/host typecheck`、`pnpm --filter @topos/host lint`，app 与文件集合插件同理；原生模块仅做本模块必要编译/真机验证，使用本机临时 SDK 环境约定，不固化路径。
- 跨层恢复与终态按 testing.md 选对应 BDD，由指挥在汇聚时运行；不得以跑全仓替代本片风险识别。核心逻辑变异分别针对 C06 作用域、C20 终态、C21 发布/幂等，记录失败数和还原证据。
- 真机检查 24 场景亮暗、窄窗/长内容、键盘、失败/空态、壁纸确认、多显示器/后台通知/隐私遮罩；非本机支持的平台如实留未验证，不能用设计图代替产品证据。

本阶段仅进行了文件读取、源码检索、图稿浏览、Sumi task/context 查询及 Impeccable context；Sumi 提示读取回执未记录（沙箱写入范围限制），未由此安装/更新配置。没有执行测试、构建、boundary confirm 或 run check。本文件不改变运行行为，所有接口均为拟新增或待 owner 登记。

## 8. 待指挥裁决（影响实施，不以默认值冒充批准）

| 编号 | 问题                                                                    | 推荐选项及理由                                                                                                                                                                                           |
| ---- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1   | 手动标题与插件 presentation.title 谁优先？归档标题接线归谁？            | 手动标题优先，插件其他展示字段原样保留；S2 提供单一 title reader，S8 集成归档调用。避免任务头改名后归档又恢复旧名；若要求插件标题不可改，需公开可重命名能力标志并说明禁用原因。                          |
| P2   | “自己的任务文件”是可继续对话的历史快照，还是原样日志/扩展状态保真恢复？ | 首期批准 §6 的历史快照，明确工具证据只读、授权/运行不恢复；完整消息与可选附件可继续使用。若选原样日志，需另冻结封印/序号/跨作用域 ID 重映射及插件导入公开契约，当前 forkSession 不足，不能直接开工写入。 |
| P3   | 隐藏准备/原子发布由哪一公共 owner 实现？是否支持非本地后端？            | 指挥指定 S1 协调平台中性会话种子发布端口并覆盖所有读者，首期限定具备该能力的本机后端；本片不绕接缝直接搬目录。端口未合入时只交预览/导出，C21 写入明确阻塞，不伪造成功。                                  |
| P4   | 原型退出引导可到空工作面，现有壳按缺项强制进入引导，采用哪种门禁？      | 支持退出查看空工作面，发送仍由真实工作区/模型判据阻止；称呼跳过沿用原持久化。S2 提供引导视图，S1 调整壳门禁、S7 保持偏好；不新增永久 onboarded 标记。                                                    |
| P5   | 文件限额、浮窗默认及终态驻留是否接受提案？                              | 接受 §6.1 限额与15分钟预览期作为首期上限，浮窗默认关闭、成功/停止5秒、失败保留至处理；基于实测再调整集中常量。以上为规格参数，不借用原型数字，不宣称经过性能验证。                                       |

### R35 · C20 偏好回执校验

2026-12-01，v1；复用 R28 S2 失败恢复设计，保持当前默认关闭状态与既有错误恢复入口。

![R28 S2 失败恢复初稿 v1（复用）](../../assets/r28/r28-draft-v1.png)

读取与保存回执必须先在应用契约入口校验 enabled、position、display；非法值不能进入 React 状态或原生窗口配置。读取失败保留默认值或最近合法值，显示既有错误区并允许重新读取；保存失败保留最近合法值并允许再次保存。不得用可选链把非法回执当合法偏好。亮暗主题、窄窗、键盘与焦点沿用现有组件；本轮没有布局和运动变化，原生窗口仍待真机验收。设计源为 assets/r28/draft.py，未把复用设计标记为本轮新绘或真机截图。
