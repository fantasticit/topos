# Q3 伙伴与群聊：功能规格与事前 UX 初稿

版本：初稿 1；日期：2026-11-27；状态：待指挥审阅，未获界面实施确认。本次仅设计 G14–G18，不改产品代码。本文件内的接口均为**提案**，不代表仓库已有能力或已完成接线。

## 设计边界与证据

遵守 change `design.md` 第二阶段 U10：单机长期伙伴、角色定义与实例分离、主对话、记忆、例行任务、私聊及多伙伴群聊；U3/U4/U7/U8：云服务保持未连接。平台只提供通用机制，具体身份、伙伴措辞和通信规则由插件拥有。用户界面“伙伴”不替换既有“智能体”定义目录。

本阶段授权交付自包含 HTML，不写其他 change 文件。初稿入口与状态矩阵见 [UX 索引](ux/index.md)。这些是事前设计，不是产品截图、功能验收或 Cindy 原屏复刻。后续产品实施前仍须由指挥审阅并补初稿亮暗/窄窗图片及对应 design 引用，本轮不以 HTML 冒充原生验证。

证据根：`R=/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer`，`M=同仓 apps/desktop/src/main`，`D=同仓 docs/product-rules`。下表列实际读取的关键源码与结论；文档中的退役机制不当作现行实现。

| 功能 | Cindy 机制与源码证据                                                                                                                                                                                                                                                   | Topos 采用与差异                                                                                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| G14  | `R/features/bots/BotsHomeView.tsx` 的 canonical 会话解析/缺失创建；`BotRosterView.tsx` 的名称、头像、主模型与防重复提交；`TeammatesSection.tsx` 混合伙伴/群摘要；`botReadState.ts` 主进程读位投影与账号代际栅栏；`D/cindy-bots-runtime.md` §1–2                        | 固定主会话与完整历史；本地用户隔离，无云账号前提。定义是模板，实例不是召唤一次的执行成员。                                                 |
| G15  | `BotGroupChatView.tsx` 的乐观发件箱、分页合并/失效防护；`BotGroupCreateDialog.tsx` 成员资格与固定选择顺序；`ChatThreadPanel.tsx` 独立话题面板；`D/bot-group-chat.md` §2–5、§10；`BotDirectMessageView.tsx` 明确为只读历史                                              | 本机群消息库是权威，与 Cindy 当前服务器群不同。恢复可写伙伴间私聊是用户新增要求，不声称来自 Cindy 当前可写页面。主对话引用与话题同样设计。 |
| G16  | `BotAutomationsSettings.tsx` 按伙伴项目投影普通调度并跳转自动化编辑；暂停在途先确认；`BotLifecycleSettings.tsx` 重启/恢复/删除/历史；`BotMemorySettings.tsx` 列表→详情→编辑、版本冲突；`BotSkillPage.tsx` 技能开关/编辑；`BotAuthorizationCard.tsx` 按请求与修订号授权 | 复用既有调度、记忆、技能 owner；不复制 Cindy 已退役的 V1 例行引擎、夜间自主循环。默认不建定时任务、不自动抽取记忆。                        |
| G17  | `BotMarketDialog.tsx` 目录/详情、按包绑定安装回执；`BotImportForm.tsx` 来源→分类预览→勾选→回执，固定请求标识对账、变更拒收                                                                                                                                             | 本机包/本机只读适配器；不搬角色资产，不扫描全盘、不接管源调度；在线市场未连接。安装事务由 Q6 单一拥有。                                    |
| G18  | `BotHomeComputerSetting.tsx` 与 `M/companion-cloud/types.ts` 的主力电脑/转移失败分类；`D/cloud-companions.md` 的云资料与执行归属分离                                                                                                                                   | 仅展示本机运行位置与未连接，保留能力查询形状；本轮无设备目录、租约转移、同步或远端执行。                                                   |

截图已查看：Cindy `home-dark.png`（伙伴分区与头像/摘要）、`scheduled-dark.png`（自动化双栏与空历史）；没有伙伴详情、群聊或私聊专项截图，精确像素对照**未确认**。原 v6 routes 中只有 050“欢迎与角色”，已对照 `light-050.png` / `dark-050.png`；其欢迎页不是 Q3 功能稿。检索原型 `ux6-*.js`、`settings*.js`、`app.js` 未找到长期伙伴或群聊机制，故不虚构已有场景编号。Q3 使用新场景编号 Q3-01–Q3-09。

视觉权威：`packages/topos-app/DESIGN.md` R0 覆盖节、`slices/r0.md` 尺寸表；侧栏 260px，导航 36px，设置轨道 920px，单边 32px，组圆角 12px，行内距 16px，标题20/500、组标题16/500、行名13、辅助12。聊天正文15/1.6、气泡最大720px、Cindy标准轨道914px。中性主题来自 `theme-palette.json`，不沿用旧绿色默认。HTML 内联同源 token 快照满足自包含要求；离线语义控件描绘 antd 的尺寸/结构，**并未加载真实 antd**；产品必须使用 antd + 现有 Provider，禁止复制初稿控件实现。

## 共同归属、持久化与契约

### 单一 owner 与依赖方向

建议新增 `packages/topos-plugin-companions/`，同时拥有伙伴实例和群/私聊通信，内部按领域拆模块；避免实例删除和通信成员撤销形成双向插件依赖。这个包名仅是本规格提案，须指挥确认。既有 `@topos/plugin-team` 继续只拥有角色定义及其现有协作机制；`@topos/plugin-memory`、`@topos/plugin-automation`、`@topos/plugin-skill` 各守已有事实来源。伙伴数据不写入黑板，也不以黑板充当群聊。

依赖：新 owner → 定义 owner（必需）；→ 记忆/自动化/技能（可选，manifest `required:false`，缺席有明确降级）。定义 owner 不反向依赖新 owner。所有调用经 `peers`，不得 import 插件内部文件、读宿主内部目录或拼 `users/<uid>`。发行层注册包与依赖，平台目录不出现该插件标识与专有名词。

已确认的通用基础：`topos-plugin-node-api/src/index.ts` 的 `PluginAgentAccess` 有 `createSession/submit/selectSummon/readInputOutcome/listPending/answer/cancel/subscribe`；`user-runtime.ts` 的 `createSession(...prepare)` 可在公布前准备归属；`data-scope.ts` 提供 epoch 与失效回收。它们不等于伙伴事务或定向私聊端口。宿主有无为用户级后台贡献实际装配全部所需端口，实施前须逐一确认。

平台新增只允许通用的侧栏集合贡献、受管理会话可见性/路由投影、按作用域隔离的存储/执行端口；新增原语必须证明至少两个真实消费者（如任务集合与其他注入集合）且未安装任何具体插件时仍成立，不能为Q3单独特设。现有 `AppSidebar.tsx` 有任务段，未确认可注入完整集合段，不能仅靠普通导航按钮宣称满足 Cindy 侧栏。新增集合 slot 的具体公共类型待 Q1/壳 owner 对齐，建议 `{key,title,order,items,empty,actions}`，项包含 `key,title,summary,route,unread,phase`；平台原样渲染，不解释 key 或按插件分支。

### 数据形状（均有 schemaVersion、revision、创建/更新时间）

| 对象                    | 关键字段与事实来源                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DefinitionSnapshot`    | `definitionId, definitionWorkspaceId, revision, hash, displayName, avatarRef?, instructions, modelBinding?, grantsTemplate`；定义 owner 经公开 resolve 返回受限快照。现有 `team.agents.list/save/remove/probe` 不是冻结版本的保证，需新 peer resolve。 |
| `Companion`             | `id, userId, workspaceId, definitionSnapshot, name, avatarRef?, canonicalSessionId, status, authorizationRevision, lastActivitySeq`；userId/epoch由调用上下文提供，不信任前端传值。                                                                    |
| `Conversation`          | `id, kind:main/group/direct/thread, workspaceId, participantIds, rootMessageId?, parentConversationId?, status, revision`；main 与实例1:1，direct恰好两位不同伙伴，群包含本机用户及2–6位伙伴（提案，见待裁决）。                                       |
| `SessionLink`           | `conversationId, companionId, sessionId, purpose:main/group/direct/thread, definitionRevision, authorizationRevision`；唯一键 `(conversationId, companionId)`；线程独立，不复用主上下文。                                                              |
| `Message`               | `id, conversationId, sequence, sender:{kind:user/companion,id}, clientRequestId, body, attachments[], quote?, createdAt, runReceiptId?`；quote只存同一会话原消息id与受限摘要，渲染时不作为新指令。                                                     |
| `Thread`                | `id, parentConversationId, rootMessageId, conversationId`；每个根消息最多一个话题，重复 ensure 返回同一id。                                                                                                                                            |
| `ReadPosition/Reaction` | `readerId, conversationId, sequence` 单调前进；`messageId, actorId, reactionKey` 唯一，撤销幂等；“已读”只代表本地可验证的阅读，不代表伙伴理解。                                                                                                        |
| `Outbox/Turn`           | `requestId, conversationId, acceptedSequence?, status, inputIds, participantSnapshot, generation, budget, terminalOutcome?`；接受消息与回执关联持久化，响应丢失先查回执再重试。                                                                        |
| `CompanionResources`    | `workspaceRef, memoryNamespaceRef?, skillRefs[], automationIds[], grants[]`；只存引用，记录正文/调度状态由对应 owner 提供。                                                                                                                            |
| `ImportIntent`          | `requestId, sourceAdapterId, previewId, sourceDigest, selection, definitionResult?, companionResult?, warnings, status`；归一化内容和来源摘要不包含凭据。                                                                                              |

存储由公开 store/docs/blobs 与插件作用域句柄分配，owner 自管版本化文档/消息分页/事务日志，路径实现留在插件内；跨插件只存 opaque 引用。伙伴是**用户下固定工作区实例**，切换工作区不迁移或改主会话；侧栏按工作区显式过滤，能返回原位置。角色定义可在另一个被授权工作区解析后冻结快照，运行不跨读其内部目录。独立用户不能查询同一伙伴；账号/工作区切换后旧异步结果不得回写新页面。

消息序号由 owner 持久事务分配，不能用墙钟排序或前端数组位置代替；允许序号间隙但不倒退。生命周期资源先 quiesce 封口、取消/结算在途，再 close。跨 owner 的资源创建用持久意图与补偿，不假设跨插件原子事务。崩溃恢复通过请求标识核对宿主输入结果，不能因 ACK 丢失再次运行模型或工具。

### 共同公开接口提案与其他组

所有签名语义上接受绑定用户/工作区/epoch 的上下文；写入含 `requestId`，可覆盖对象含 `expectedRevision`，返回 `{receiptId,status,revision,value?,problem?}`。问题返回机器码与可操作原因，不把内部错误原文直接渲染。

| 接口与 owner                                                          | 消费方及约束                                                                                                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q3 `companions.create/get/list/update/set-status/ensure-main`         | UI、Q4 语音；ensure-main 每实例唯一，改名或模型压缩不新建主线。                                                                                                                                |
| Q3 `conversations.create/list/get/send/read/stop/ensure-thread/react` | UI、Q4；返回稳定会话/消息/执行回执，内部代理 Session 不作为公共身份。                                                                                                                          |
| Q3 `companions.resources/grants/update-grants`                        | UI；调用可选 owner 的公开端口，授权撤销立即阻止新调用，运行中按审批边界停止。                                                                                                                  |
| Q3 `handoff.accept/status/cancel`                                     | Q4：输入 `requestId, companionId, conversationId, sourceRef, text, attachmentRefs`；输出固定 `handoffId, inputId?, receiptId`，结果回原 conversation，可取消且重试不重复提交。语音通话不在Q3。 |
| Q1 `history.read/search` 与中性路由/归属投影                          | Q3 主线及线程历史读取；群消息仍由Q3拥有；普通任务列表按明确投影显示，不能按标题或隐藏目录猜归属。现行可用契约需双方确认。                                                                      |
| Q5 `lifecycle.quiesce/resume`（语义提案）                             | Q3 后台执行停止确认、重启恢复；Q3不控制宿主退出，不依赖窗口是否打开。                                                                                                                          |
| Q6 `package.inspect/install/status/cancel` 与来源适配器输出           | Q3 G17 消费；Q6持有文件扫描、包版本/哈希/许可与安装事务，Q3持有实例化和实例回执；不得双重安装。                                                                                                |
| Q7 `connection.capabilities`                                          | Q3 G18仅消费：`{mode:local-only, remoteAvailable:false, syncAvailable:false, reason:service-not-connected}`；未来字段可扩展，主版本不兼容拒收。不得现在登记伪设备。                            |
| 既有定义 owner `definitions.resolve-snapshot`（新增提案）             | 新伙伴 owner通过peer消费，固定正文快照；原定义改/删不改既有实例，更新需用户比较后确认。                                                                                                        |
| 既有记忆/调度/技能 owner 的按实例资源与访问令牌                       | 需公开授权namespace/filter与生命周期校验；当前按实例的公开端口**未确认**，禁止退回共享用户记忆或私有路径。                                                                                     |

## G14：长期伙伴身份、主对话、近况与侧栏

**用户价值**：每次找回同一位伙伴，连续阅读自己的对话，知道哪位需要处理；不把角色模板与一次执行混同。

**归属/入口**：定义仍在“智能体”，新 owner贡献任务段上方“伙伴”集合；伙伴与群混排，段头加号→新建伙伴/新建群聊，菜单不含未提供的云邀请。伙伴名/头像进入主线，更多→伙伴资料。已关注优先、其余按真实最新活动；无消息不虚构摘要或时间，显示“尚无对话”。无伙伴显示创建入口。通过集合内搜索覆盖伙伴与群，复用全局搜索则需贡献结果而非新增全局搜索框。

**数据/持久化/作用域**：上述 Companion、DefinitionSnapshot、SessionLink；关注/置顶与读位属于当前本地用户。名称重复允许身份可分辨（可读工作区副标题），不能凭显示名路由；规范化重名策略待裁决。创建成功前不公开半成品，角色快照+实例+主线按意图落盘并对账。主线完整记录由通用会话 owner持有，索引只存归属；历史压缩不删消息、不换实例id。

**主流程/状态机**：`draft → validating → provisioning → active`；失败→`needs-attention`，保留名称/定义/头像草稿；取消在提交前丢草稿并还焦点，已提交后按request查询再取消未完成准备。运行状态独立：`idle/queued/running/needs-input/failed/stopping/cancelled`。实例生命周期 `active → pausing → paused → active`，`active|paused → archiving → archived`，删除走G16清理；不把运行失败当成实例删除。重启只重建上下文，保留主线。

**失败/恢复/降级**：缺模型可保存暂停实例与资料，但不能发送；提供打开模型配置的实际入口。定义 owner缺失时不允许新建，既有快照可读，运行若无法解析公开召唤路径则标不可用；主会话缺失需唯一性锁/持久意图修复，不在每次点击盲建。读位只在窗口前台、内容可见且到末尾推进，后台/旧记录滚动不清未读。

**行为验收**：A14-1 同定义创建两实例有不同id与主线；A14-2 应用重开/跨日/压缩/改模型后主线id和完整历史不变；A14-3 创建ACK丢失重试只有一实例；A14-4 后台来信/旧记录停留保留未读，前台读到末尾单调清除；A14-5 用户切换后旧响应不污染，工作区过滤不迁移归属；A14-6 原定义删除后快照保持、升级只显式应用；A14-7 模型缺席可读不可发且配置回来保留草稿。

**实现任务/文件（计划，不是本轮改动）**：新包 `src/types.ts, definition-snapshot.ts, instance-store.ts, main-session.ts, roster-projection.ts, node/control.ts, plugin.ts`；`src/surface/CompanionRoster.tsx, CompanionProfile.tsx, CompanionConversation.tsx`；`test/instance-store.test.ts, main-session.test.ts, roster-projection.test.ts`。定义包新增 `src/node/definition-snapshot-control.ts`；壳仅增加通用集合 slot/渲染，文件由壳 owner确认，不在平台写伙伴文案。

## G15：多伙伴群聊、伙伴间私聊、引用与话题

**用户价值**：用户可在一处与多位伙伴讨论；伙伴之间有明确收件人和独立话题，不污染各自主对话。引用不等于另开话题。

**归属/入口**：同一新 owner通信模块。侧栏加号→新建群聊，输入名称与勾选本机可用伙伴；群头→成员/发言方式/归档。私聊从伙伴资料“伙伴间私聊”→选另一位伙伴；用户是本机监督者，可以查看并明确发起一条转交请求，发送者仍记录为用户，不伪造伙伴发言。伙伴主动发送必须有单独可撤销授权及受限工具。用户与单伙伴的一对一就是G14主对话，不再造第三种主线。

**数据/作用域/持久化**：Conversation、Message、Thread、ReadPosition、Reaction、Outbox/Turn属于固定用户/工作区。群成员用实例id，私聊对按排序后的两个id唯一；每一对可有独立话题，不复用主会话。消息引用只在同一conversation，线程根用验证后的父会话消息关联；跨话题转贴只复制用户选择的摘要与显式来源，不能把私聊上下文自动搬入群。附件走公开blob引用、读取时重新校验会话权限；不保存外部本机任意路径。

**发言状态机**：`draft → sending → accepted(sequence) → queued → running → needs-input? → completed|no-output|failed|cancelled`。消息接受和模型执行是两件事，模型失败不删除已接收用户消息。首期选择**始终轮流**，被@按选择顺序，无@按成员顺序；每位每轮最多一次，群一轮最多6次伙伴回复，禁止自主无限续圈（与Cindy自动并行/多圈不同，待指挥确认）。成员回答再@其他伙伴只提出下一轮候选，须用户“继续讨论”确认；同名手输@有歧义不发送，保留草稿并给选择候选。轮次预算/权限由执行owner强制，UI不能扩权。

**私聊状态机**：创建独立conversation→用户授权单次转交或双方已授权的有界往来→发送方明确收件id→收件方执行→结果回该私聊；同一请求最多一次收件执行，双方各最多一回复，后续须新请求。暂停任一方阻止新交接，保留历史。引用回复留在当前会话；创建话题确保唯一线程，并在独立Session注入经过校验的根消息背景（低信任资料，不是system指令）。

**停止/失败/恢复**：用户停止整轮→stopping，停止当前input并取消尚未开始者；停止请求失败不得标已取消，保留“停止未完成/重试”。已接受的伙伴回复保留，终态后晚到输出隔离且不重新开轮。成员被撤销/归档，当前轮停止其后续调用，历史作者保留当时名称快照。发件失败保留正文/附件/引用；重试同requestId，ACK不明先查，不重复群消息与运行。崩溃后未确定结果标“需要确认”，只对账不自动重跑外部副作用。关页面不取消任务，明确停止才取消。

**缺依赖**：无模型仍可看历史、保存草稿，发起回复不可用；附件能力缺失隐藏新增附件入口并保留原有可读文字/不可用说明。本机群不要求Q7连接；跨账号邀请与远端成员本轮不提供。授权/会话公开执行端口缺失时只读，不降级读宿主内部历史库。

**行为验收**：A15-1 群/主线/私聊/线程四种上下文互不串消息；A15-2 ACK丢失与并发发送只有一消息且sequence单调；A15-3 两同名成员@仅选中id执行；A15-4 停止终止当前及排队者，晚到不重启；A15-5 同根重复开线程只有一Session，关闭还焦点；A15-6 引用其他会话拒收；A15-7 私聊两方权限交集，撤销后在途/未来交接被截断；A15-8 分页刷新保留旧消息并拒旧epoch，失败不擦当前历史；A15-9 表情增删幂等且不触发模型；A15-10 读位不代表模型回复或第三方真人已读；A15-11 群附件越权读取拒绝；A15-12 回复预算耗尽停下，用户可显式续轮。

**实现任务/文件**：新包 `src/conversations.ts, message-store.ts, conversation-outbox.ts, turn-coordinator.ts, direct-delivery.ts, thread-sessions.ts, read-positions.ts, reactions.ts, attachments.ts`；`src/surface/GroupConversation.tsx, GroupCreateDialog.tsx, DirectConversation.tsx, ThreadPanel.tsx, MessageActions.tsx`；相同目录镜像 `test/`行为用例，核心轮次/取消/幂等必须变异检验并接真实入口。平台不加伙伴分支，Q1只消费通用路由元数据。

## G16：专属资源、记忆、技能、例行任务与生命周期

**用户价值**：伙伴长期维护用户授权的内容，用户能看见、纠正与撤销；应用关闭时不承诺仍执行。

**归属/入口**：伙伴资料二级导航“资料 / 记忆 / 例行任务 / 能力与授权 / 伙伴间私聊 / 连接”。专属工作区引用来自公开工作区端口，实际目录由宿主选择/创建，不自动Git初始化。记忆列表→详情→编辑；例行任务只投影该实例拥有的自动化，编辑进入既有自动化界面并带opaque ownerRef。能力页列真实可用技能、当前授权与撤销操作，不复制全部插件配置页。

**数据/持久化/作用域**：记忆必须具备由记忆owner签发的实例隔离namespace/token，写入与检索都受限；现有四层memory scope本身不证明伙伴隔离成立。技能正文由技能owner持有，伙伴保存启用引用和固定版本。调度存伙伴引用、目标conversation与结果投递位置，调度事实/下次运行/历史仍在自动化owner；用户选择“发送到主对话”或“仅在例行任务记录中查看”，首期默认前者。内置默认例行任务为零，无模型运行不自动建任务或绕过审批。

**状态机/失败**：资源页 `loading → empty|ready|error|dependency-unavailable`；编辑 `clean → dirty → saving → saved|conflict|failed`，冲突保留草稿并提供对比/重新载入，不静默覆盖。记忆删除确认，保留审计与可恢复版本，取消不写；授权 `requested → approved|denied → revoked|expired`，每次运行重验revision。定时运行复用调度状态，暂停有在途先确认，确认失败或无法确定在途数量不能当0继续暂停。

**暂停/归档/删除**：暂停封口所有主动/定时/群/私聊入口，再向调度owner暂停，再取消或等待用户决定的在途input；待结算后才paused。部分失败保留“暂停未完成”与可重试清单。归档同样停调度且保留主线和资源；恢复不自动复开用户已停的任务。删除先确认影响与保留历史选择，tombstone先落盘以阻止迟到创建，再逐owner清理引用/调度，最后移除实例；默认保留只读对话记录，物理清理另走维护授权，不删除共享角色定义、其他伙伴或用户工作区文件。重启上下文不清记忆与消息。

**缺依赖/可接受异常**：记忆缺失只读已有获授权缓存快照（如没有就显示不可用），禁止降到用户共享记忆；调度缺席不显示虚构下次时间，入口说明不可用；技能缺席保留引用列表与缺失原因、不能加载；未授权工具保持需要确认。应用退出期间错过时间遵守现有自动化策略，不新建补跑循环；后台服务/模型不可用如实反馈。

**行为验收**：A16-1 同定义两实例记忆互不可见；A16-2 群/私聊只读授权范围，撤销即时封口；A16-3 记忆CAS冲突保留双方版本；A16-4 调度投影仅列ownerRef匹配项，编辑不复制第二份调度；A16-5 暂停时未知在途阻止确认，部分失败不伪paused；A16-6 删除与迟到保存竞态不复活任务；A16-7 结果只投递选择的原conversation一次；A16-8 关闭记忆/技能不影响历史阅读；A16-9 宿主退出后重开不重放已完成副作用。

**实现任务/文件**：新包 `src/resource-links.ts, grants.ts, lifecycle.ts, resource-reconciliation.ts`，`src/surface/CompanionMemory.tsx, CompanionRoutines.tsx, CompanionCapabilities.tsx` 与镜像测试；记忆包新增 `src/node/owner-namespace-control.ts`，调度包新增 `src/node/owner-binding-control.ts`（名称/既有能力复用待对应owner确认），技能包只新增确实缺少的公开启用/快照端口。跨包不能按伙伴专有id特判，ownerRef采用通用受验证声明。

## G17：本机伙伴包、来源导入与未连接市场

**用户价值**：从自己的本机角色资料迁入可编辑副本，不复制凭据、后台任务或来源程序的执行身份。

**归属/入口**：伙伴加号→从本机导入；新建表单有“从已有角色创建”。包来源及格式适配Q6拥有，Q3负责预览后的定义副本/实例初始化。独立“在线目录”区域显示未连接，无虚构排名、下载量、版本与可点击安装。与既有智能体目录保持可互达。

**来源/数据/持久化**：支持格式严格来自Q6适配器声明，首期 Topos 自有版本化JSON及选定第三方只读适配器，未确认名单不在UI声称支持。包提案 `schemaVersion, metadata:{name,description,license?,source?}, definition, resources:[{kind,path,digest,size}]`，不携带userId/sessionId/云设备/密钥/已授权grant。只读扫描授权范围，不执行脚本、不跟随范围外符号链接。预览记录摘要/数量/排除原因、来源哈希与过期时间；正文/头像/记忆/技能/调度分别可选，调度导入默认暂停且需另确认，跨会话历史不纳入角色包。

**状态机**：`selecting → inspecting → preview → confirming → importing → complete|needs-attention|failed|cancelled`。确认前重验digest；变更→重新预览。新角色定义id/实例id/主线id独立，重复确认用同request查receipt。安装完成后实例初始化失败显示分别的回执，不宣称全部完成。重试只重做未完成项，取消在提交前零写入；提交后停止未开始项并完成回执，不能把已保存定义当未写入。

**失败/降级/恢复**：格式未知/主版本不兼容拒收，来源无权限或扫描取消保留已选择位置；无适配器说明不支持并保留从已有角色创建路径；在线服务缺席不影响本机导入。对恶意路径/过大包/重复条目/哈希不一致由Q6统一拒收，限额从契约读取，HTML不编造数值。导入完成不自动授权技能工具或恢复调度，也不停止/改写源程序调度。

**行为验收**：A17-1 预览和取消不写来源或目标；A17-2 来源改变拒收并清过期preview；A17-3 重复提交/ACK丢失只建一份独立副本；A17-4 失败补偿只清新建目标、不删来源；A17-5 私有凭据/会话身份不复制；A17-6 缺依赖标出具体项，其他可用；A17-7 导入调度保持暂停；A17-8 模型未配置可保存暂停伙伴；A17-9 在线目录不返回伪结果。

**实现任务/文件**：Q6负责包检查/适配器/安装文件清单，本组不重复规划其实现；新owner `src/import-plan.ts, src/import-receipts.ts, src/surface/CompanionImport.tsx`，镜像 `test/import-plan.test.ts, import-receipts.test.ts`；定义owner提供“创建独立副本”公开操作。来源具体格式名单见待裁决。

## G18：本机运行位置与云未连接

**用户价值**：准确知道伙伴只在本机工作，避免把可读本地记录误认为跨设备同步已开通。

**归属/入口**：伙伴资料→连接，显示“运行位置：本机”“跨设备同步：未连接”；不显示未知设备名、在线圆点、切主力电脑或邀请按钮。Q7拥有未来身份/传输/设备目录，Q3只消费能力快照。

**数据/作用域/持久化**：本轮运行位置从实际本地执行能力推导，不生成cloud actor/device id。能力查询为上文local-only形状；不持久化访问令牌、远端队列或影子实例，离线没有“等待同步”的假消息。未来外部引用与本机instanceId分开，协议保留未知可选字段，主版本断代拒收。

**状态机/失败/恢复**：本轮固定 `local-only`，若能力读取失败为 `unknown` 且保留本地入口；不是“正在连接”。Q7 future `connecting/connected/disconnected` 不在本轮实现。当前同步/转移请求直接返回 `CAPABILITY_UNAVAILABLE`，不改变伙伴归属、不排队、不重试联网；取消/恢复不适用远端事务。切换本地工作区仍遵守G14固定归属。

**缺依赖**：Q7缺席保持未连接，本机主对话/群聊/私聊/例行任务仍可按各自依赖工作。模型可能需要BYOK网络访问，“本机伙伴”指身份/数据与执行归属，不声称模型离线。

**行为验收**：A18-1 无Q7时不发网络连接请求、不造设备；A18-2 同步/转移调用失败且本地身份/消息不变；A18-3 能力查询失败不清本地历史；A18-4 未连接不阻断本机群聊；A18-5 重开应用仍只有原本机实例，无影子副本。

**实现任务/文件**：新owner `src/connection-capabilities.ts, src/surface/CompanionConnection.tsx` 与镜像测试；Q7后续提供通用连接adapter，本轮不新建服务端或桌面壳IPC。

## 实施顺序、UX 映射与回执

1. 指挥裁决open-questions，冻结跨组owner与公开契约；确认definition快照、实例隔离记忆与侧栏集合slot能真实提供。
2. G14持久身份/唯一主线/读位→G16资源与授权→G15本机通信/轮次/话题→G17导入接线；G18能力降级可独立推进。每步先行为测试再实现再Wire，测试import用`@/`，单文件有效代码≤500行。
3. 仅跑影响文件用例及相关包typecheck/lint；实例隔离、消息幂等/取消、删除竞态做变异检验。之后原生桌面亮暗/窄窗与减少动态/透明按同一入口对照设计。

| 新场景 | 功能    | 主要动作与状态                              | HTML                           |
| ------ | ------- | ------------------------------------------- | ------------------------------ |
| Q3-01  | G14     | 伙伴/群混排、空列表、手动创建本页草稿、搜索 | `ux/companions.html`           |
| Q3-02  | G14/G16 | 定义与实例、资料、模型缺失、保存失败保留    | `ux/companion-profile.html`    |
| Q3-03  | G14/G15 | 主对话、引用、线程、停止；无消息/加载/失败  | `ux/main-conversation.html`    |
| Q3-04  | G15     | 建群、成员选择、@身份、有界轮次与话题       | `ux/group-conversation.html`   |
| Q3-05  | G15     | 伙伴间独立私聊、监督者明确转交、未授权      | `ux/direct-conversation.html`  |
| Q3-06  | G16     | 记忆搜索/手动编辑、空态/冲突                | `ux/companion-memory.html`     |
| Q3-07  | G16     | 例行任务投影、投递位置、空态/依赖不可用     | `ux/companion-routines.html`   |
| Q3-08  | G17     | 来源→预览→确认；无来源/解析失败/来源变更    | `ux/companion-import.html`     |
| Q3-09  | G18     | 本机与未连接，保持本地可用路径              | `ux/companion-connection.html` |

设计稿的数据策略：默认无预填伙伴、群、消息、记忆、任务、设备、版本号或诊断记录。有数据态由审阅者在页面里输入后生成**本页临时草稿**，不调用模型、不产生假回复/假运行回执；状态选择器明确位于设计审阅栏，不进入产品。加载/失败也是显式选择的设计状态，不能算实际后端结果。关闭/刷新即清除，初稿不持久化私人输入。

本轮回执（按本阶段“只写本目录”覆盖共用slices回执路径）：覆盖上述9个新设计场景、5项功能规格；产品实现均未开始；新增/修改公共接口数为0（只有上文提案）。未运行测试、类型检查或构建。验证命令与视觉检查结果见 `ux/index.md` 末尾。未完成：指挥审阅、初稿PNG、真实antd/宿主接线、模型/消息执行与原生视觉验收。需要裁决的问题集中在 `open-questions.md`。
