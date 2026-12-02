# Q1 实现 A：任务组织与会话控制能力层回执

日期：2026-11-26（工作区本地日期）。依据 `specs/q1-tasks/spec.md` 与 `design.md` 末尾第二阶段裁决。本轮只有能力层，没有新界面；独立 HTML 初稿保持作废，不将其计为实现或验收证据。没有提交、推送或修改锁文件。

## 交付范围与完成边界

| 功能                       | 本轮已接线的能力                                                                                                                                                    | 未完成或外部依赖                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| G01 编辑、删除、分叉、回退 | 追加式修订；模型与重放统一过滤；最后提问编辑草稿、独立重发回执；按真实用户轮删除回答；独立任务种子分叉与任务族查询；纯对话回退；预览过期、并发与幂等保护            | 文件快照与恢复属于 Q2，当前明确不可用；含附件的编辑重发暂拒绝并保留草稿；尚无独立“重试回答”操作，现阶段须使用编辑历史与显式重发流程          |
| G02 持续目标               | 新独立插件；设置、暂停、继续、清除、结构化裁决；轮数与真实 token 限制；队列/审批优先；重启暂停、未知接收不重发；控制入口、工具、后台服务与发行清单接线              | 真实模型遵循结构化裁决的效果待凭据验收；界面与限额编辑交互留下一阶段                                                                         |
| G03 长对话导航与图片分享   | 真实可见提问锚点及回答摘要；版本固定的正文/附件引用导出；在线分享返回未连接                                                                                         | 导航显示、PNG 光栅化/剪贴板归界面阶段；朗读与播放生命周期消费 Q4，不在此实现语音引擎                                                         |
| G04 通知与恢复             | 单任务静音与全局通知共同裁决；不影响未读/审批；本机中断候选、显式新输入继续与持久接收回执；主动停止不列异常                                                         | 原生通知改动待指挥编译及真机验证；运行时插件实例操作继续消费既有公开 control，未新增实例管理 UI；未实现批量恢复界面                          |
| G05 正文检索               | 当前用户跨工作区真实正文有界全文扫描、分页游标、历史代次复核、覆盖范围与截断反馈；修订内容即时过滤；扫描检查点持久化                                                | 本轮不是持久倒排索引或向量索引；语义服务未连接；日期、归档筛选及增量索引重建尚未实现                                                         |
| G06 收件箱与延期           | 唯一聚合入口返回待处理/进行中/稍后处理/已处理四区；真实运行、审批、未读、保留事实；到期只重新归类；取回、保留任务标已读、普通任务复用完整归档；输入/归档/恢复清延期 | 已按延期时日志/状态活动边界区分已有与新增错误或待确认；静置来源的隐藏策略、分区排序及分页留后续                                              |
| G07 标签与视图导航偏好     | 用户级标签目录 CAS、增量关联、排序、删除影响预览与原子解绑；列表/收件箱独立偏好；中性贡献引用的导航排序与隐藏                                                       | 本轮只交付数据和 RPC，实际渲染、筛选及动态导航目录应用留界面阶段                                                                             |
| G27 辅助调用               | 真实标题/下一步推荐路由、单次健康检查、独立输入日志/用量、取消与迟到结果拒用；自动标题接真实成功终态，手动标题优先；推荐可由 RPC 调用，不自动提交主任务             | 候选路由最多保存三项，当前只执行首选，不自动故障转移；推荐草稿应用归界面；工作分支命名属于 Q2；S9 用量汇聚只交付消费端口，不改其他组聚合逻辑 |
| G33 语言                   | 简体中文/英语/跟随系统的独立 CAS 偏好与有效语言回退；稳定错误代码映射为安全本地化说明；不改回答语言                                                                 | 全 UI 字典迁移、插件翻译贡献与原生菜单同步留界面/Q5/Q6 阶段；未知错误不会回显原异常                                                          |

上表如实区分能力基础与完整功能。本轮不宣称九项已全部达到最终产品验收。

## 公共入口、导入路径与签名

所有宿主函数统一从 `@topos/host` 导入（根入口重导出 `src/task-capabilities-api.ts`）；插件不能导入宿主实现，仍走公开插件端口与自身 control。面向客户端的真实入口是 `dispatchControl` 已注册的 RPC。请求中的用户身份始终取宿主上下文，不接受自报用户编号。

`TaskRef = { workspaceId: string; sessionId: string }`；`MessageAnchor = { seq: number; historyRevision: number; messageId: string }`。RPC 使用平铺 `workspaceId/sessionId`；下列函数的第一个参数均为 `host: ToposHost`，表中省略。持久状态的 revision 与任务日志尾序号是不同作用域。

| 函数 / RPC                                                                                 | 主要签名与结果                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readTaskHistory` / `task.history.read`                                                    | `(ref)` → `{ref, ownerEpoch, historyRevision, messages:[{role,text,anchor,attachments?,inputId?,at?}]}`                                                                                                                                        |
| `previewTaskHistory` / `task.history.preview`                                              | `(ref, anchor, operation)`；操作为 `edit-last/delete-message/fork/rewind` → `HistoryPreview`，含有效期、移除 seq、边界、草稿、`filesCapability:'unavailable'`                                                                                  |
| `commitTaskHistory` / `task.history.commit`                                                | `(request: HistoryCommit, signal?)`；请求含 `ref,previewId,requestId,expectedRevision,restoreFiles?,replacementText?` → `HistoryResult`；同 requestId 参数变化拒绝，重试不二次修改                                                             |
| `readHistoryOperation` / `task.history.operation`                                          | `(operationId)` → `HistoryResult                                                                                                                                                                                                               | null`；prepared 可根据日志事实或已发布种子确认 committed |
| `cancelHistoryOperation` / `task.history.cancel`                                           | `(operationId)`；只可取消尚未提交的持久意图，已提交原样返回，不承诺撤销                                                                                                                                                                        |
| `resendHistoryInput` / `task.history.resend`                                               | `({operationId,modelProfileId,sandboxMode})` → `{operationId,inputId,status,modelProfileId,sandboxMode}`；状态 `dispatching/accepted/unknown`；不重做历史修改、不自动重试未知接收                                                              |
| `listTaskBranches` / `task.branches.list`                                                  | `(ref)` → `{items,links,truncated}`；返回任务族关系，父任务删除后子任务仍有独立日志；尚无完整不可访问父节点展示模型                                                                                                                            |
| `taskHistoryNavigation` / `task.history.navigation`                                        | `(ref)` → `{historyRevision,items:[{anchor,questionPreview,answerPreview}]}`                                                                                                                                                                   |
| `readMessageExport` / `task.history.export-content`                                        | `(ref,anchor)` → 当前可见正文、附件引用与 `onlineSharing:'unconnected'`；旧版本拒绝                                                                                                                                                            |
| `searchHistory` / `history.search`                                                         | `(input:HistorySearchQuery,signal?)`；`query,workspaceIds?,pageSize?,cursor?,semantic?` → `{items,generation,ownerEpoch,coverage,hasMore,cursor,semanticStatus}`                                                                               |
| `historyIndexStatus` / `history.index.status`                                              | `()` → `mode:'bounded-scan'` 与上次扫描范围，明确 `requiresRecheck`，不冒称已建全量索引                                                                                                                                                        |
| `readTaskOrganization/patchTaskOrganization` / `task.organize.get/patch`                   | `(ref)` 或 `(ref,expectedRevision,patch)` → `TaskOrganization`；patch 仅静音、延期、已读活动，标签另走增量操作                                                                                                                                 |
| 标签函数 / `task.tags.*`                                                                   | `listTaskTags()`；`saveTaskTag({id?,name,colorToken,expectedRevision})`；`attachTaskTag(ref,tagId,attach)`；`reorderTaskTags(ids,expectedRevision)`；`previewTagDeletion(tagId)` → 短期 token；`commitTagDeletion(token)` → 原子删除目录及关联 |
| `taskAttentionSnapshot` / `task.attention.snapshot`                                        | `(signal?)` → `{ownerEpoch,items,incompleteWorkspaceIds}`；每项含真实运行/审批/错误/未读/保留、源声明和四区判据                                                                                                                                |
| `wakeTask/completeInboxTask` / `task.inbox.wake/complete`                                  | `(ref)`；取回不调用模型；完成返回 `marked-read/archived`，保留事实未知时拒绝归档                                                                                                                                                               |
| `listTaskRecovery/continueTaskRecovery/readTaskRecovery` / `task.recovery.*`               | 列表 `(signal?)`；继续 `({ref,runId,expectedRevision,requestId,continueAsNew:true},signal?)`；查询 `(requestId)`；未知供应商接收不具备继续资格                                                                                                 |
| 视图/导航偏好 / `task.view-preferences.*`、`navigation.preferences.*`                      | 读 `(mode)` / `()`，写 `(mode,revision,value)` / `(revision,value)`；返回 `{revision,value}`，列表与收件箱分键保存                                                                                                                             |
| `readLocalePreferences/saveLocalePreferences` / `locale.preferences.get/set`               | `()` / `(revision,requested)` → `{schemaVersion,revision,requested,effectiveLocale}`；语言仅 `system/zh-CN/en`                                                                                                                                 |
| `describeLocaleError` / `locale.error.describe`                                            | `(code)` → `{code,locale,title,reason,nextAction}`；未知代码安全回退，原始异常不作为正文                                                                                                                                                       |
| `readAuxiliaryRoute/saveAuxiliaryRoute` / `auxiliary.route.get/set`                        | `(purpose)` / `(purpose,expectedRevision,value)`；purpose 为 `title-generation/prompt-recommendation`；路由值 `{enabled,profileIds}`                                                                                                           |
| `generateAuxiliary` / `auxiliary.generate`                                                 | `({ref,purpose,requestId,healthCheck?},signal?)` → `AuxiliaryCall`，含源/路由 revision、profileId、状态、真实 usage 或 null、结果；同 requestId 不重复调用                                                                                     |
| `cancelAuxiliary/auxiliaryCallStatus/listAuxiliaryCalls` / `auxiliary.cancel/status/usage` | `(requestId)` / `(requestId)` / `()`；S9 消费 `listAuxiliaryCalls(host)` 的 `{items,truncated}`，不从模型正文推断 usage；重启后 prepared/running 对外为 unknown                                                                                |

### 失效与输入一致性

- `AgentEnvelope` 新增 `type:'task.history.changed'`，字段 `ownerEpoch/ref/historyRevision/operationId/kind/invalidatedSeqs/derivedRef?`。持久提交后广播；同请求重试不再次发布。客户端需按 revision 重读；丢失通知仍可用 RPC 恢复，不依赖事件恰好一次。
- 通用历史原语从 **`@topos/core/session-history`** 导入：`historyRevisionEvent(operationId,removedSeqs)`、`historyRevisionOf(event)`、`filterHistoryRecords(records)`，以及既有分叉边界/重绑函数。没有在 core 写任何具体插件知识。
- `deriveMessages` 与 `replayEvents` 均消费同一过滤；旧截止点仍按当时事实投影。不能修订未来、受保护记账/修订事件；保留摘要覆盖了拟删除原文时拒绝不安全修改。原日志不截断。
- 分叉复制当前有效历史，再截前缀；不从旧边界复活已删内容。新种子含来源事件、独立身份；完整展示批次仍由 core 原语检查。
- 非分叉修订持久后清空旧内存帧并重设日志前缀，保留旧轮去重桶；新连接按修订后的日志重放。已打开窗口替换转录快照的消费属于后续 UI。
- `serializeSessionOperation(host,sessionId,operation)` 从 `@topos/host` 导入；同任务提交准备与历史/收件箱修改串行，异任务独立，等待上限 64。
- `ToposHost.submit` 的第 11 个可选参数为 `{workspaceId,throughSeq}`，在共享门内复核历史后才提交；编辑重发和中断继续为两个真实消费者。
- `ToposHost.ensureTaskSession(sessionId,explicitWorkspaceId?,force=false)` 支持显式目标作用域；没有任务不凭空创建。
- `ToposHost.onEnvelope(listener,retainServices=true)` 增加可选参数；宿主辅助服务传 false，内部监听不自行启动插件后台服务。服务关闭会退订、取消辅助调用并等待在途后台读取。

### 插件公开面

新包 **`@topos/plugin-goal`**，`src/plugin.ts` 为真实激活入口，桌面发行清单已声明，可卸载；平台代码无该插件标识或领域特判。

- controls：`goal.read/set/pause/resume/clear`。统一平铺 `workspaceId/sessionId`；set 的 `value:SetGoalInput` 包含 `objective,maxTurns,maxTokens,expectedRevision,modelProfileId?,sandboxMode?`，resume 传 `expectedRevision`。
- 状态为 `active/paused/completed/blocked/limit-reached/cleared`；`revision/generation` 分别守护编辑与旧裁决。暂停/清除先立屏障，取消只作用于自身活动输入；普通输入与审批优先。
- 工具 `goal_status({status:'continue'|'complete'|'blocked',generation})` 只接受当前目标输入。后台 `goal-controller` 在真实状态事件后推进；重启恢复 active 为 paused，不自动重发。
- 插件只通过 `@topos/plugin-node-api` 的 agent、模型、运行时公开布局/文档端口工作；持久化按当前用户，记录由插件独有键空间拥有。
- `@topos/plugin-node-api` 增量公开 `PluginAgentSession.hasPendingInput?`、`PluginAgentEnvelope.stopped?`、`PlatformInputUsage` 与 `PlatformInputOutcome.usage?`。缺队列事实时目标 blocked；真实终态无 usage 时保留 unknown，设置 token 限制则停止推进，不造零值。

### 跨组消费边界

Q2 文件恢复未合入可用公开提供者，本轮仅通过历史预览的 `filesCapability:'unavailable'` 和 `restoreFiles:true` 的显式拒绝隔离；没有读 Q2 存储或实现影子文件恢复。待 owner 提供绑定 ref/revision 的预览、prepare/apply/compensate/status 贡献后再联调。Q2 分支命名、Q4 语音、Q5 原生生命周期/菜单、Q6 翻译贡献与 S9 汇聚均未代实现。

## 数据与失败恢复

- 组织数据为当前用户 `desktop-preferences` 中的单个原子文档，标签目录、任务关联和目录/任务 revision 分开。删除标签只解绑，不删任务日志。
- 历史预览与操作、重发、恢复 claim、辅助路由及调用分别使用公开用户布局下的专用文档键；请求编号经 SHA-256 派生键名，不拼请求路径。锁只由本机存储的 `runExclusive` 提供，不以异步读写冒充 CAS。
- 预览有效期 5 分钟；历史扫描每任务最多 100000 记录/32 MiB，每工作区最多 1000 任务，最多 10000 命中；范围不完整会明确返回，不伪装空结果。分支关系最多读取 10000 条；标签最多 256 个、单任务最多 32 个。
- 重发与恢复在派发前保存意图；未知接收不自动再发。恢复候选必须是确切中断终态，主动停止不参加。历史已修改而重发失败保留草稿与操作回执。
- 辅助调用先保存独立输入，再真实请求模型；结果回写与取消共用同键锁，源历史/路由变化则 stale。手动标题优先，推荐不自动发送输入；用量缺失保留 null。
- 窄入口为增量公开契约，没有引入新核心事件联合分支；历史事实使用自描述 extension，旧未知扩展投影规则保持 none。汇聚时仍需统一审阅协议兼容口径。

## 验证命令与结果

只跑受影响包与边界用例，没有全仓测试。

1. `pnpm --filter @topos/core exec vitest run test/session/history-revision.test.ts test/session/derive.test.ts test/session/derive-neutrality.test.ts test/session/replay.test.ts test/session/replay-agent-events.test.ts test/session/replay-extension.test.ts test/session/replay-turn-prelude.test.ts test/session/fork-rebase.test.ts test/session/fork.test.ts test/session/attachment-history.test.ts`：原 63 条通过；随后新增摘要保护用例，`test/session/history-revision.test.ts` 独立复验 3 条通过。共 64 个不同用例。
2. `pnpm --filter @topos/host exec vitest run test/history/history-wire.test.ts test/history/history-search.test.ts test/auxiliary/auxiliary-calls.test.ts test/task-organization.test.ts test/task-inbox.test.ts test/task-recovery.test.ts test/session-operation-gate.test.ts test/task-notification-policy.test.ts test/model-auxiliary.test.ts`：19 条通过。覆盖真实 RPC→磁盘→模型派发、删除重连、检索失效、分叉、组织事务、恢复与辅助取消。
3. `pnpm --filter @topos/host exec vitest run test/input-idempotency.test.ts test/task-metadata.test.ts test/task-import.test.ts test/archived-tasks.test.ts`：最后结果见本节补充记录。归档旧用例的 finally 已改 await dispose，避免临时目录清理越过宿主关闭。
4. `pnpm --filter @topos/host exec vitest run test/plugin-agent-access.test.ts -t '提交时|会话、'`：2 条通过；剩余真实日志端口用例依赖监听锁端口，留指挥复验。替身补齐队列查询，断言真实 backlog 会透传。
5. `pnpm --filter @topos/plugin-goal exec vitest run`：2 文件、5 条通过。包括结构化状态、真实终态去重、未知 usage、暂停屏障、重启不重发、真实激活/control/后台入口及持久存储。
6. `pnpm --filter @topos/plugin-node-api exec vitest run test/input-outcome.test.ts`：4 条通过；目标输入用量不串下一轮，缺失不造零。
7. `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/distribution-catalog.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts test/package/plugin-control-scope-neutrality.test.ts test/package/provider-platform-ownership.test.ts test/package/host-work-run-ownership.test.ts test/package/plugin-no-testing-in-src.test.ts`：7 文件、50 条通过；没有更改守卫。
8. `pnpm --filter <包名> typecheck`、`pnpm --filter <包名> lint`，包名分别为 `@topos/core`、`@topos/host`、`@topos/plugin-node-api`、`@topos/plugin-goal`：均已通过；最终收尾复验见补充记录。
9. 四个上述包的定向 build 已运行；宿主声明输出最初发现 `SavedValue` 无法命名，显式导出后构建通过。为现有 dist 缺失还执行过 `pnpm --filter @topos/plugin-node-api... build` 与 `pnpm --filter '@topos/host^...' build` 构建依赖，不是全仓测试。
10. `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md` 已登记；`sumi task/context` 已读取；`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 首次 PASS（delta，`check#r20261127041326739-e97081`），只有受保护路径 info，没有放宽规则；最终回执落盘后重跑记录在补充记录。

### 变异、红绿与排查证据

- 历史修订首次测试先因缺实现失败，再接 derive/replay 与真实 RPC；插件控制器与入口测试先红后绿。辅助调用及组织事务均从真实 RPC 入口验证，没有只有导出的孤立代码。
- 核心变异：把 `history-revision.ts` 最后的 `return visible` 改为 `return records`，运行 `test/session/history-revision.test.ts`，2 条中 **1 条失败**，错误表现是已删除 seq 重新进入可见历史。随后逐字节恢复，SHA-256 `b00df2d71def969ae0ae8ecd6faed6f59be24bd8e2b331ff19dc2c2bb1c95959` 一致；正确实现复验 3 条通过。
- 新增重连回归曾红：磁盘已修订，但 `attach` 发出旧内存帧；提交后清旧缓存/重设权威前缀，复验通过。
- 归档扩展回归暴露关闭时后台写入临时目录；基线替换与当前实现对照后，收紧辅助服务生命周期：内部监听不自行 retain 后台服务，关闭等待在途后台读取。没有通过重试 rm、固定 sleep 或忽略失败掩盖问题。
- 起初 host 测试缺 SDK dist，补构建后正常。宽目录筛选 `test/history` 曾同时选中现有 `test/history-replay.test.ts`，19 条都在启动锁端口阶段受沙箱限制失败；之后使用明确文件清单，没有重复运行同一端口阻塞。

## 汇聚与真机复验

- 新增一个 workspace 插件包，声明依赖仅现有 `@topos/core` / `@topos/plugin-node-api` 和现有开发工具；没有新增外部依赖、安装依赖或改锁。本机为新包临时借用 host 的 node_modules 软链接（忽略文件，不交付）；指挥须 `pnpm install` 统一更新锁并按发行流程构建新包。
- Rust 只修改 `packages/topos-desktop/src-tauri/src/background_notifications.rs`：取不到当前任务通知偏好时不沿用另一任务配置。未执行 cargo 或原生编译；由指挥代编译。
- 指挥复验：`test/history-replay.test.ts`、`test/plugin-agent-access.test.ts` 全文件，以及涉及监听锁端口的宿主联调用例；沙箱无此监听能力，本轮不冒称通过。
- 真机核对：全局/单任务通知组合、前后台切换、多窗口取消/重连、原生通知导航、重启待确认目标、真实 BYOK 辅助调用及 usage。模型替身通过不等于供应商效果验收。
- 后续界面：在 R1 应用壳合入后，以 gallery 真实组件搭建消息操作、分支树、回退预览、目标控制、导航/图片导出、恢复清单、收件箱、标签、辅助用途与语言设置；界面必须消费本回执真实降级，不呈现虚构服务结果。

## 最终补充记录

- 宿主主回归 12 文件、28 条全部通过；另跑归档 15 条全部通过，合计 43 条；agent 端口子集另外 2 条通过、1 条未选中（监听端口复验项）。无仍失败的本机无端口用例。
- 归档清理竞态最终根因是辅助服务的在途读取没有纳入关闭等待；修正为登记每个后台 Promise、退订后取消并等待，归档全文件复验通过。保留用例 finally 的 await，保证资源关闭先于临时目录清理。
- 四个改动包 typecheck/lint 均通过；宿主最后一轮 typecheck/lint/build 均退出 0。core、SDK 与新插件定向 build 退出 0。
- 最终已运行 Sumi delta 检查：`PASS check#r20261127042052619-e9afff`，只有 5 条受保护路径 info、无 next。`git diff --check` 通过；没有修改守卫或锁文件。
- 本回执中的未完成项继续开放；没有新增需要用户改变既有裁决的问题。需指挥协调 Q2 公开恢复能力，并统一安装 workspace 新包/锁文件、编译 Rust 与复验端口及真机项目。

- 收尾补齐延期活动边界：设置延期时记录 `snoozeThroughSeq/snoozeStatusRevision/snoozeOwnerEpoch`，旧错误可延期，新错误/待确认提前唤回；读取不提交输入。新增行为用例先红后绿，相关四文件 6 条通过；该补充使宿主不同用例总数增加 1 条。

- 延期状态边界同时绑定宿主代次，避免重启后拿旧进程状态序号压住新的待确认事项；最终补充涉及的用例、静态检查与 Sumi 再次定向验证。

## 第二阶段 gallery 初稿回执

本节只记录能力层之后的新一轮 UX 初稿，不改变上文能力完成边界。

- 新增 `packages/topos-app/gallery/q1-tasks.html` 及其本地组件目录：14 个 scene，覆盖 Q1-01～13（分叉拆为确认、任务族、新分支对话三态）。新增插件自有 `packages/topos-plugin-goal/gallery/goal-preview.html` / `.js`，共 15 个主要界面入口。
- 每屏默认有数据主态，统一提供空态/加载/失败/未连接与亮暗切换；附编辑、删除确认、延期、标签/视图/导航等子状态。完整地址与逐项 Cindy 参照见 `../specs/q1-tasks/ux/index.md`。
- 真实组件复用：应用/设置壳、侧栏/任务行、工作栏、输入器、用户消息、Markdown 与头像；控件为 antd，主题和字号来自 token。没有修改产品页面或能力层，没有调用真实 RPC、模型、存储和剪贴板；无新增依赖、锁文件或提交。
- 原先 13 份独立 HTML 初稿已删除。新公共承载器仅在 gallery 内按参数加载本地模块，未新增产品公共接口；插件文字和领域 UI 保持插件所有。
- 源码独立审阅及修正记录见 UX 索引。浏览器端口被沙箱拒绝，视觉、键盘与窄窗截图均由指挥复验，本轮不能宣称视觉通过。

### Gallery 验证记录

- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：通过；`pnpm --filter @topos/plugin-goal typecheck`、`pnpm --filter @topos/plugin-goal lint`：通过。
- 插件 gallery 额外检查：`pnpm --filter @topos/app exec eslint ../topos-plugin-goal/gallery/goal-preview.js --max-warnings=0`、`node --check packages/topos-plugin-goal/gallery/goal-preview.js`：通过。插件不新增 React/antd 依赖，由开发预览承载器注入实际组件实例。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts`：25 条通过。没有修改任何守卫。
- 依赖缺少 dist 时执行 `pnpm --filter '@topos/app^...' build`，6 个依赖包构建通过；仅构建依赖，没有全仓测试。
- 使用 Vite Node API、`configFile:false` 与 React 插件，单独打包 `gallery/q1-tasks.html` 到 `/private/tmp/topos-q1-gallery-build`：通过。没有启动宿主插件；这是离线打包证据，不是浏览器截图。真实 Markdown 组件带来的大块体积提示保留，不改产品打包策略。
- `.agents/skills/impeccable/scripts/impeccable detect --json packages/topos-app/gallery/q1-tasks packages/topos-plugin-goal/gallery`：返回 `[]`。`git diff --check` 通过。独立源码复核发现的五项问题及后续两个目标定位问题均已修正；没有把源码复核当作视觉通过。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261127062902290-98ab72`（delta，只有受保护路径 info）。回执与最后微调后再做收尾检查，结论不外推真机。
- 不新增行为测试：本轮只新增可撤销的 gallery 初稿和本地演示状态，产品业务逻辑未改变；跨包中立性按受影响守卫验证。无新公共产品接口，无新增待裁决问题。

## Gallery 第一轮审阅修正回执

- 已查看指挥提供的 Q1 全部 30 张亮暗截图与 `report.tsv`，覆盖此前 15 个主要入口；本轮修正清单及相对路由见 `../specs/q1-tasks/ux/index.md`。
- 预览控制改为右下角浮动入口，默认收起、展开提供本地样例说明/场景/状态/主题；不占应用壳标题栏或设置栏。窄窗入口缩为图标按钮，任务列表开关放入工作栏；壳继续使用 100% 视口高度。
- 样例补充真实任务行与工作栏读取的 `preview` 字段，显示中文任务名；朗读禁用项及原因收进消息更多菜单，输入器任务控制成为图标下拉；视图/标签操作进工作栏，标签列表最小 40px 行高与轻分隔，新增标签同行输入。
- 持续目标改用 `/gallery/contribution-preview.html?entry=...`，由应用 HTML 加载 React 入口并读取插件自己的纯 JS 预览模块；旧插件 HTML 仅作兼容跳转。缺少路径、模块加载失败、缺少导出均有提示。平台承载器不枚举插件；没有新增平台到插件的静态依赖、RPC 或存储写入。
- 按指挥授权修复共用组件：`packages/topos-ui/src/shared/ui/AppOverlay.tsx` 打开后将焦点放至本弹窗可编辑输入或主要操作，保留调用方回调及键盘焦点样式；`SettingsShell.tsx` 聚焦搜索输入，避免返回按钮抢占焦点。`PluginSurfaceIcon.tsx` 补充中性的视图、标签、侧栏语义图标。无公共接口签名变化。
- TDD：共用焦点新增 2 条行为用例，修复前 2 条失败，修复后通过。设置注册增加 1 条初始搜索焦点回归；搜索输入的真实可访问角色为 `searchbox`，纠正测试查询后通过。相关 3 文件共 7 条通过。
- 变异：将共用弹窗焦点回调条件 `if (open)` 改为 `if (!open)`，2 条焦点用例均失败；逐字节还原，SHA-256 `5cda48eb6647d50595475305d88da3cc76116112552e404a70ddd641b2961b8f` 一致。恢复后重新验证，不以变异运行结果代替正常验证。
- 已运行 app/ui/goal 的包级 typecheck 与 lint；插件预览 JS 另经 ESLint 与 `node --check`。平台插件归属与中立词汇两文件 25 条通过，未改守卫、依赖或锁文件。
- 离线构建：通过 Vite Node API（常规 React 插件、不启宿主）同时构建两个应用 HTML 与插件预览 JS，启用 `preserveEntrySignatures: 'strict'` 保留预览导出；输出在 `/private/tmp/topos-q1-review-build`。仅作入口与导入链证据，未声称浏览器截图通过。
- `git merge --ff-only codex/desktop-ux-v6` 因无法写入 `ORIG_HEAD.lock` 被沙箱拒绝，已按指挥要求跳过，没有重试或改 git 元数据。需指挥同步集成分支，并浏览器复验 15 个入口的亮暗/窄窗、菜单浮层、初始焦点与键盘归还。无新增待裁决事项；没有提交。
- 最终验证：app/ui/goal 的 typecheck/lint 均退出 0；变异恢复后 3 个相关测试文件 7 条通过，插件边界 25 条通过。最终构建退出 0（1m04s），随后静态核对两个应用 HTML 的脚本文件存在，并直接导入构建后的预览模块确认 `createPreview` 为函数。保留真实 Markdown/预览组件导致的大块体积提示，不改产品打包策略。
- Sumi 收尾：`PASS check#r20261127065837913-d74b00`（delta，5 条受保护路径 info、无待修问题）；`git diff --check` 通过。新一轮浏览器截图尚未验收。
