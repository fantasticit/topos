# Team / Subagent 在 App 中的剩余所有权断点

> 日期：2026-10-06
>
> 分支：`feat/unified-plugin-boundary`
>
> 范围：只诊断当前工作树里的 App 剩余所有权；不改生产代码、不更新 `tasks.md` /
> `migration-ledger.md`、不提交。
>
> 判定基线：`design.md` §12.2–12.4、§15.1 与 `tasks.md` 4.6a / 4.6b / 4.10a。
> 这里不以包名命中数作完成判据；App 即使只 import owner 的窄入口，仍可能在 owner DTO、
> 状态机、身份格式和呈现上拥有整条业务链。

## 1. 结论

Team / Subagent 的 App 侵入不是三条 import，而是四条闭环业务链仍由 App 实现：

1. `transcript-model.ts` 按 `member.*` / `subagent.*` 事件名分派，两个 reducer 在 App 内合并
   乱序帧、构造行标识、解释状态与失败原因，再由 App 组件画专用卡；
2. Team 活动面板把 Work 树、召唤名册、成员帧、黑板和 External Agent 任务表做五方 join，
   App 自己定义 Team DTO、DAG、成员活动状态和全部呈现；
3. 黑板读取、解析、游标、增量合并、重试与刷新触发器都在 App；刷新判据甚至直接解释
   `blackboard_read` / `blackboard_write` 工具名和 `member` 终态；
4. 子代理执行记录由 App 从专用行 id 反解子代理 id，再用 owner 的 `childSessionIdOf` 拼出派生
   会话 id，最后把任意会话 id 交给通用 `session.replay`。

因此，以下三种“修法”都不成立：

- 只删 `@topos/plugin-team/*` / `@topos/plugin-subagent/*` import，把 `memberOfRef`、cursor 或
  session-id 算法抄进 App；
- 把 App 文件移进 owner 包，但仍由 App import React 组件或调用 owner DTO；
- 把当前活动面板塞进 Team 已有 `route` surface。该 route 的语义是工作区级 Agent / 团队目录管理，
  不是当前会话的观察入口；这么做会改变入口、位置与焦点，也会混淆生命周期。

真正目标是：

```text
持久事实 / 实时 owner 状态
  → owner materializer / view model
  → transcript-card 或 conversation-overlay surface
  → App 只分派 slot、opaque handle 与通用 fallback
```

当前没有一条 transcript 链可以立即完整迁走：`transcript-card` 的生产 Wire 仍被 4.6a / 4.6b 与
冻结 v1 兼容回执阻塞。Team 活动链不受冻结事件本身阻塞，但当前 Team 没有活动 topic，
`PluginSurfaceHost` 也没有把通用 topic 订阅转交 iframe；而把活动入口从 Inspector 内联模块移到
`conversation-overlay` 是可见交互变化，必须先补 UX 初稿。已有 S-APP-04/05 只裁决 trajectory，
不能冒充 Team 活动面板的事前设计。

## 2. 当前 owner import：数量小，泄漏面很大

生产代码的直接 owner import 只有三处：

| App 文件                                                     | import                         | 实际泄漏                                                                    |
| ------------------------------------------------------------ | ------------------------------ | --------------------------------------------------------------------------- |
| `features/conversation/model/activity/team-activity-data.ts` | `memberOfRef`                  | App 从 Work `assigneeRef` 解释 Team 成员身份，再构造 Team 成员 / 工作项视图 |
| `features/conversation/model/activity/team-board-data.ts`    | `emptyCursor`、`unreadCountOf` | App 拥有黑板 DTO、merge 与未读呈现；owner 只提供算法                        |
| `features/conversation/model/transcript/subagent-log.ts`     | `childSessionIdOf`             | App 知道子代理派生会话的寻址规则，并获得可回放的真实 session id             |

`package.json` 因此直接依赖两个 owner 包，`vitest` alias 又为 Team surface/cursor/member-ref 与
Subagent session-id 开口。`test/package/dependency-audit.test.ts` 目前把这些窄入口列为允许项；这只是
“不会把 Node 图带进 webview”的构建门禁，不是所有权门禁。

反过来，最大侵入都没有 owner 包名：`transcript-member.ts`、`transcript-subagent.ts`、
`team-activity-data.ts`、`member-turns.ts`、`use-team-board.ts` 和专用组件全是 App 自己的代码。
所以最终门禁必须同时禁止 App 中的专用事件名、工具名、行 kind、DTO 与组件目录，不能只扫 import。

## 3. 真实数据流与逐文件调用图

### 3.1 Team / Subagent transcript reducer 与卡片

```text
AgentEnvelope frame
  → app/composition/live-state.ts / transcriptFromLog
  → transcript-model.ts
      ├─ SUBAGENT_EVENTS = subagent.started/status/report
      │   → transcript-subagent.ts::applySubagent
      │   → GuiRow { kind:'subagent', id:`subagent-${id}`, expert/status/reason/... }
      └─ MEMBER_EVENTS = member.started/progress/status/report
          → transcript-member.ts::applyMember
          → GuiRow { kind:'member', id:`member::<member>::<workItemId>`, execution/... }
  → transcript-groups.ts
      ├─ groupMembers()
      └─ 识别 subagent_start，压掉重复派发工具卡
  → AppTranscript.tsx
      ├─ member group → TeamBoard.tsx → TeamMemberCard / blackboard / trail
      └─ subagent row → ProcessCard.tsx → SubagentLogView.tsx
```

逐文件所有权：

| 文件                                   | App 现在拥有的 owner 行为                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `transcript-model.ts`                  | 具体事件名集合、分派顺序、删除同 work task 行、按专用行查专家名                            |
| `transcript-subagent.ts`               | started/status/report 的乱序合并、行 id、父子关系、终态、失败原因、专家与报告摘要          |
| `transcript-member.ts`                 | 四种 member 帧合并、行 id / `workItemIdOfRow` 反解、任务标题与结论覆盖规则、执行环境       |
| `transcript-types.ts`                  | `GuiRowKind` 内建 `subagent` / `member`，以及 expert/execution/workTitle/reason 等专用字段 |
| `transcript-groups.ts`                 | Team 成员成组规则和 Subagent 派发工具卡去重                                                |
| `AppTranscript.tsx`                    | Team 卡的分组入口、两种专用 process kind、成员执行流吸附、owner 组件装配                   |
| `ProcessCard.tsx`                      | 按 `row.kind === 'subagent'` 选择专用入口和文案/状态                                       |
| `TeamBoard.tsx` / `TeamMemberCard.tsx` | Team 名册、黑板、成员执行导轨、状态、身份、失败与分派的最终呈现                            |
| `SubagentLogView.tsx`                  | 子代理执行记录 modal、idle/loading/ready/failed 状态机、重放内容与入口文案                 |

这里不是“通用 transcript 恰好显示两种行”。App 明确知道 owner 事件、owner 状态和 owner 身份，
并决定怎样把多个帧折成一张卡。按 §12.4，最终 App 只应收到
`descriptor | surface-instance | none`，不得保留事件名 switch 作为永久兼容层。

### 3.2 Team 活动面板：五方 join

```text
WorkItemView[]                  SummonCard roster
  │ status/dependsOn/           │ member/profession/avatar/leader
  │ assigneeRef                 │
  └──────────────┬──────────────┘
                 ▼
 team-activity-data.ts
   → memberOfRef(assigneeRef)
   → TeamTaskNode / TeamMemberView / phase / progress / DAG
                 ▲
                 │ member GuiRow（expert / execution / progress）
                 │
 TeamBoardData ◄─┴─► ExternalExecutionLookup(run/turn id → member/project)
   │                    来自 use-external-workflow.tsx 的 ExternalTaskView
   ▼
 TeamActivityPanel / TeamDag / TeamTaskDetail / TeamRoster / TeamMemberCard
                 ▼
 ActiveDock → ConversationMonitor 的“团队”模块 → ConversationInspector
```

| 文件 / 模块                                          | 真实职责                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `team-activity-data.ts`                              | Team 专用 view model；把 Work 树与名册对齐，解释 `member-ref`，导出成员八态、任务五 phase、进度、依赖与锚点 |
| `team-dag-geometry.ts`                               | Team DAG 布局与连线几何                                                                                     |
| `team-experts.ts`                                    | 从 member transcript 行补齐 Team 成员实际 expert / execution                                                |
| `TeamActivityPanel.tsx` 及 Team DAG/Task/Roster 组件 | 完整活动面板与所有 Team 专用呈现                                                                            |
| `active-dock.ts` / `ActiveDock.tsx`                  | 硬编码 `topos.team.member`、`topos.subagent`、`member` / `subagent` kind 和专用形态选择                     |
| `ConversationMonitor.tsx`                            | 硬编码 `team` module、“团队”分区与 Team 面板装配                                                            |
| `ConversationInspector.tsx`                          | 把上述 Team 模块固定在“任务监控”页签内                                                                      |

既有 Team `route` surface 只承载目录管理（`agent-collaboration`）。当前会话活动最接近
`conversation-overlay` 的语义，但现状是 Inspector 内的内联 section；直接换槽会改变入口、容器、
焦点返回、窄窗和动效，不能标成“严格等价”。若希望保持当前位置，就必须先设计一个领域无关的
Inspector surface slot；不得新增 `team-monitor` 这种单消费者平台槽。

### 3.3 黑板 store / control / cursor

```text
AppWorkspace.tsx
  → 从 summon.summoned 取 team id
  → useTeamBoardRefresh(service, session, transcript, team, live.board, workspace)
      ├─ 初次 / 换作用域：ConversationService.readTeamBoard
      │   → board-commands.ts
      │   → plugin.call('team.blackboard.read')
      │   → board-parse.ts::asBoard/asCursor
      └─ 增量触发：扫描 App GuiRow
          ├─ blackboard_write / blackboard_read 工具行定稿
          └─ member 行进入终态
      → team-board-data.ts::mergeBoard
      → dispatchLive({type:'hydrate', board})
      → live-state.ts 的单一 live.board
      → transcript TeamBoard + TeamActivityPanel
```

这条链有四个所有权问题：

1. `TeamBoardData` / `BoardEntry`、响应解析与 merge 都由 App 定义；
2. App 直接调用 owner control id，并解释 owner 工具名 / 成员终态来决定刷新；
3. `live.board` 是一个未显式以 `{workspace,session,team}` 为键的全局格，作用域安全靠 hook 的 epoch
   与主动清空维持；
4. cursor 虽然调用 owner 实现，但仍由 App 持有、合并和呈现。

正确边界不是把 control id 改名，而是 Team owner 提供按 scope 绑定的活动/黑板 snapshot 与增量 topic，
owner surface 自己解析、合并 cursor 并呈现。仓库已有通用 Host/App plugin-topic transport，然而 Team
manifest 尚未声明活动 topic，Team 也没有 `topicContribution`；同时 `PluginSurfaceHost` 当前请求分派
只有 workspace、conversation、control 等能力，没有把 topic subscription 转交 iframe。三者缺一都
不能声称 live Wire 完成。

### 3.4 Subagent session-id 与执行记录

```text
subagent GuiRow.id
  → transcript-subagent.ts::subagentIdOfRow
  → transcript/subagent-log.ts::subagentSessionIdOf
  → @topos/plugin-subagent/session-id::childSessionIdOf(parent, subagent)
  → app/composition/subagent-log.ts::SubagentLogPort.load(realSessionId)
  → diagnostics readSessionReplay / Host session.replay
  → SubagentLogView modal
```

这里最危险的不是一次直接 import，而是 App 得到了真实 child session id 和“任意 session replay”能力。
迁移后 transcript-card 应收到 owner 在写入时封存的 payload，或绑定当前事件、surface、session、
generation 的只读 handle；owner surface 只能按 handle 读取自己这次呈现需要的执行证据。把
`childSessionIdOf` 移进 iframe、再让 iframe 调 `conversation.replay(derivedId)`，只是把泄漏从 App 主
realm 搬进插件 realm，仍绕过 §12.4 的 capability 约束。

### 3.5 Team 与 External Agent 的 App 侧隐式联接

```text
use-external-workflow.tsx
  → ExternalTaskView.turns[].id / task.member / directory.cwd
  → ExternalExecutionLookup(instructionId)
  → AppTranscript.splitMemberTurns
  → member-turns.ts
      ├─ 从 assistant row.runId 找 External task
      ├─ 以 task.member 对齐 member GuiRow.name
      ├─ 从顶层移除这段执行流
      └─ 嵌进 TeamMemberCard，并附 project
```

这是 Team UI ← External Agent DTO 的跨 owner join。它不能靠把
`ExternalExecutionLookup` 改名成 `ExecutionLookup` 留在 App 来解决。`member-turns.ts` 还从 Team 行 id
反解 `workItemId`，而当前 ExternalTaskView 又没有 work item id；同一成员多拨工作时只能整段退回顶层，
现有注释已经承认这个限制。

## 4. 状态所有权与数据寿命

| 数据                                                 | 当前落点 / 寿命                 | 正确所有者                       | 迁移要求                                                           |
| ---------------------------------------------------- | ------------------------------- | -------------------------------- | ------------------------------------------------------------------ |
| `subagent.report`、Work/黑板记录、cursor doc         | 持久事实                        | Subagent / Work / Team owner     | 不复制到 App；写入时封存 presentation，冻结事件追加 compat receipt |
| `member.started/progress/status/report` agent frame  | 运行期、部分不落父会话日志      | Team owner                       | 实时 owner topic / presentation snapshot；历史不能假设这些帧存在   |
| `GuiRow(kind=member/subagent)`                       | App 会话内派生状态              | 不应存在 owner-specific App row  | 改成通用 presentation row / handle                                 |
| `TeamTaskNode`、`TeamMemberView`、phase/progress/DAG | 当前渲染派生                    | Team surface                     | 连同纯函数与测试迁入 owner，App 不接触 DTO                         |
| `TeamBoardData` / merge / cursor / unread            | App 单例 + owner 持久数据的镜像 | Team owner                       | 按 scope 的 snapshot/topic；owner surface 内合并                   |
| Subagent modal loading/error/open                    | 临时 UI 状态                    | Subagent transcript-card surface | owner surface 内部状态，不进 App store                             |
| `ExternalExecutionLookup`                            | App 运行期 join                 | Team/External/Work owner 协议    | EA-2 建立耐久、可关联的 owner 数据，App 不查 ExternalTaskView      |
| Team 面板开合、Inspector tab、滚动锚点               | App 容器临时状态                | 通用 App surface host            | 只保留与 plugin id/DTO 无关的 container 状态                       |

“模型可见即已记录”在这里同样适用：黑板内容、成员报告与子代理报告已有 owner 持久事实；UI 的
分组、状态色和 modal 开合是临时呈现，不应反写会话日志。需要历史等价的是 presentation 输入与
fallback，不是 React 状态。

## 5. slot 判定：什么能迁，什么现在不能

| 目标 slot              | 适合的数据流                                      | 当前判定                                                                                                                                                      |
| ---------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `route`                | Agent / 团队目录管理                              | 已有真实消费者；本文这些 activity/transcript/session-id/cursor 流**无一适合**。把会话活动移入 route 是语义倒退                                                |
| `transcript-card`      | member 与 subagent 事件专用卡、子代理只读执行证据 | 目标正确，但生产 Wire 被 4.6a / 4.6b 阻塞；App 还没有 transcript-card 消费路径，Host 也未签发 `PresentationInstanceHandle` / `presentation.read`              |
| `conversation-overlay` | 当前会话的 Team 活动/黑板观察工作面               | 技术方向正确，不受冻结 v1 本身阻塞；但 Team topic 与 iframe 订阅桥缺失，且从 Inspector 内联 section 迁到 workbar modal 是可见变化，必须先有 Team 专用 UX 初稿 |

因此，“立即迁入 owner”的安全范围只有：补严格所有权红测、准备 owner materializer 的纯测试夹具，
以及完善通用 4.6a/4.6b 能力；在没有真实 surface consumer 的情况下单独搬 reducer / 组件会成为 orphan，
不算纵切完成。

## 6. 冻结 v1 与 4.6a / 4.6b 的硬阻塞

`member.*` / `subagent.*` 是冻结协议里的既有事件，不能回填字段或把 `uiPresentation` 直接塞进旧
payload。设计已裁决两阶段路径：

```text
旧事实（字节不变）
  → owner compat/materializer
  → append presentation.materialized receipt
  → Host 校验 owner / generation / digest / eventSeq
  → descriptor 或 signed surface-instance handle
  → App 通用分派；owner 不可用时画 receipt 里的 fallback
```

在 4.6a 未完成前，App 没有闭合 descriptor renderer；在 4.6b 未完成前，没有持久
`uiPresentation`、signed handle、`presentation.read` 与旧事件回执。现在删 App reducer 会造成：

- 实时 `member.started/progress/status` 不再有卡；
- 历史 `subagent.report` 只能退成通用未知事件；
- 插件停用/卸载后没有封存 fallback；
- 当前 generation 的在线 owner 代码会被迫重新解释历史，违反耐久兼容。

还必须区分“协议已冻结”与“事实已经持久化”。`subagent.report` 是父会话里的持久事件，可以对既有
日志跑 compat materializer；`subagent.started/status` 与 `member.*` 是 agent frame，现有 Team 注释和
实测均表明 member 身份帧不落父会话日志。对这类瞬态帧，不能声称事后 materializer 能从不存在的
历史字节恢复完整卡片：

- 新运行应在 owner 发 frame 的同一生产路径追加独立 presentation receipt，或发布可持久化的 owner
  presentation snapshot；不能修改冻结 frame payload；
- 迁移前历史只能从 Work / blackboard 等已有耐久事实物化说得出的字段，缺失的 expert、execution、
  进度不猜；
- 若现有产品重开后本来就不恢复 member 卡，fallback 必须保持这一事实，不能为了“历史全覆盖”编造
  一张更完整的卡。

所以 transcript 的最终删除必须以“所有有耐久来源的既有历史 fixture 已物化，且在 owner 禁用时仍
等价显示”为证据；原先就没有耐久来源的瞬态字段必须有明确降级，不能以“新事件能画出来”替代。

## 7. 建议纵切（按可独立提交的边界）

### TS-1：通用 transcript presentation 闭环（4.6a / 4.6b 前置）

**范围。** 只做领域无关平台能力：闭合 descriptor renderer、`surface-instance`、签名 handle、
`presentation.read`、fallback 与 compat receipt。不得包含 Team/Subagent 事件名。

**Red。** 新增夹具插件的 transcript-card：实时、重放、插件禁用、generation 变化、伪造 handle、跨
owner 读取和 payload digest 篡改；断言 App 只按三种闭集分派。

**Wire。** 用夹具事件从写入 → receipt/handle → App transcript → iframe `presentation.read` 走完全链，
不是只测 codec 或 catalog。

**删除证据。** 此刀不删 Team/Subagent 代码，但新增严格门禁：通用 renderer 不得含
`member.*`、`subagent.*`、`team`、`childSessionIdOf` 等 owner 判定。

**UI。** 使用已归档 S-APP-02 的通用 transcript-card 容器与 fallback，严格遵守既有加载/失败态；若
实现超出该图，需要先补 UX 初稿。

**依赖 / 冲突。** 是 TS-3/TS-4 的硬前置；应与 External EA-5 共用一套协议实现，不能各造一份。

### TS-2：Team 当前会话活动改为 owner conversation-overlay

**范围。** Team 声明活动 topic 和 `conversation-overlay`；把 `team-activity-data.ts`、DAG、Team 活动
组件、黑板 DTO/parser/merge/cursor 与刷新状态机迁入 Team surface bundle。Owner topic 按
`{workspace,session,team}` scope 推 snapshot/增量，surface 自己合并，不再扫描 App tool/member 行。

**Red。** 在 Team 包先写：

- Work 树 + roster + member-ref → Team owner view model；
- 黑板 snapshot/cursor 的换 scope、增量、断线重订阅与 `__proto__` topic；
- surface 只订阅 manifest 声明的自己 topic；
- App 加一个新 fixture Team-like 插件后无需改任何 id/switch 即出现 overlay。

**Wire。** 真实 Team lifecycle 注册 topic → Host plugin-topic → App surface broker → iframe → 活动 UI；
切 workspace/session/team、断线重连和 plugin disable 都必须有端到端证据。

**删除证据。** 删除 App 的 `team-activity-*`、Team activity 组件、`team-board-data.ts`、
`board-{commands,parse}.ts`、`use-team-board.ts`、`live.board`、ConversationService `readTeamBoard`、
`ConversationMonitor` 的 Team branch 与 `ActiveDock` 的 Team 特判；App 生产源码不得再含
`team.blackboard.read`、`blackboard_write/read` 或 `memberOfRef`。

**UI。** **不是严格等价。** 现状位于 Inspector“任务监控”中的内联“团队”section；设计中的
conversation-overlay 位于工作栏入口 + modal。必须事前补亮/暗、1440/390、加载/空/断线/禁用、焦点
返回、三帧 motion 与 reduced-motion 的 Team UX 初稿。不得拿 trajectory 的 S-APP-04/05 顶替。

**依赖 / 冲突。** 不依赖冻结 v1；依赖 surface topic broker。与 EA-2 的 Host/Work 文件不重叠，
可以并行；与 EA-3 都会改 App composition/Inspector，必须分序落地。

### TS-3：Subagent owner transcript-card 与不透明执行证据

**范围。** Subagent owner 物化 started/status/report 卡；执行记录入口只携带签名 presentation handle，
surface 用 `presentation.read` 得到绑定本次子代理的只读 evidence，不接触任意 child session id。

**Red。** 从现有 `subagent-history-projection`、failure reason、dispatch-single-block、log-view 用例迁出行为
契约；新增伪造 parent/subagent/session、跨插件 handle、插件禁用 fallback 和历史 receipt 用例。把
`childSessionIdOf` 改坏时 owner 测试必须红，而 App 测试不应 import 它。

**Wire。** 实时卡、历史 `subagent.report`、打开执行记录、owner disable fallback 四条均穿过生产
transcript-card。只注册 surface、只导出 component 或只生成 receipt 都不算 Wire。

**删除证据。** 删除 `transcript-subagent.ts`、App `subagent-log.ts` 与 composition port、
`SubagentLogView.tsx`、`ProcessCard`/groups/model 的 subagent 分支、`GuiRowKind:'subagent'` 和 App 对
`@topos/plugin-subagent/session-id` 的依赖/alias。App 不得含 `subagent.started/status/report` 或
`subagent-${id}`。

**UI。** 目标是严格等价：卡片信息层级、派发工具卡去重、modal 尺寸/焦点/加载失败与运行中行为不变。
若隔离 iframe 无法保持现有嵌入/modal 行为，先补 UX 初稿再实现，不得静默改成另一个 overlay。

**依赖 / 冲突。** 被 TS-1 / 4.6b / frozen compat 阻塞；与 EA-2 无直接冲突。

### TS-4：Team member transcript-card 与跨 owner 执行关联

**范围。** Team owner 物化 member started/progress/status/report，owner card 自己呈现名册、成员状态、
黑板摘要和执行导轨；执行导轨的关联来自 owner 协议，不再查询 App ExternalTaskView。

**Red。** 迁出 `transcript-member`、team-board-card、team-member-merge、team-turn-identity、failure reason、
work-title 与 out-of-order 用例；新增同一成员多拨工作、历史缺 started、External owner 不可用、禁用 Team
fallback 与旧事件 receipt。故意错配 `memberRef` / workItem correlation 时必须红。

**Wire。** 持久事实走 compat/materializer、未来瞬态 frame 的生产路径同步追加 presentation receipt，
两者统一进入 transcript-card handle → Team iframe；EA-2 产生的委托结果必须携带 Team owner 可消费的
耐久 correlation，成员执行流只显示一次，不能由 App 摘块后再嵌回。

**删除证据。** 删除 `transcript-member.ts`、`member-turns.ts`、Team transcript 组件、groups/model/type 的
member 分支、`ExternalExecutionLookup.member/project` 在 Team 路径上的用途和 App `member-ref` import。
App 不得含 `member.started/progress/status/report`、`member::<...>` 或 `workItemIdOfRow`。

**UI。** 目标是严格等价：成员卡、黑板、执行导轨、重复抑制和转录位置不变；surface-instance 若无法
在现有虚拟化/分组容器中维持同样布局，需要先补 UX 初稿，不能把卡移到 overlay 规避难题。

**依赖 / 冲突。** 被 TS-1 / frozen compat 阻塞，并依赖 EA-2 提供正确 correlation。EA-2 未完成前迁
Team 卡会被迫继续消费 External DTO，形成伪迁移。

### TS-5：App 最终 owner switch / DTO / 依赖归零门禁

**范围。** 在 TS-2/3/4 Wire 后删除残余 `ActiveDock`、process kind、tool label/summary、fixture alias 与
package dependency 特判；保留的 App 代码只能按 slot、descriptor、opaque handle 和通用状态分派。

**Red。** 静态门禁同时扫描：owner package specifier、owner 事件/工具/control/topic 字面量、
`GuiRowKind` 专用成员、Team/Subagent DTO 名、组件目录与 session/member/cursor 格式实现；另加“装一个新
fixture owner 无需改 App”用例，防止把 switch 改名。

**Wire。** Team activity、Team card、Subagent card 三条真实生产路径仍可达，且禁用/卸载/旧历史只走
封存 fallback。

**删除证据。** `@topos/app` 的 Team/Subagent package dependencies 与所有 alias 归零；生产源码中没有
owner id、事件名、工具名、control id、DTO/store/component。测试夹具不得重新 import owner 私有组件。

**UI。** 本刀只删死路径，应严格零视觉变化；发现差异说明前面某刀 Wire 不完整，不能在这里补 UI。

**依赖 / 冲突。** 最后执行；与 EA-3 的 App 清退共享 `AppTranscript.tsx`、Conversation composition 与
依赖门禁，应串行或明确分文件所有权。

## 8. 与 External EA-2 / EA-3 的冲突图

```text
EA-2：Host 双插件 adapter → Work delegated-execution owner slot
  │
  ├─ 产出耐久 correlation：work item / Team memberRef / execution presentation reference
  │
  ▼
TS-4：Team owner member transcript-card
  │   不再消费 ExternalTaskView / ExternalExecutionLookup
  ▼
TS-5：删除 App member-turns 与跨 owner join

EA-3：External App owner surface 清退
  ├─ 若先删 ExternalTaskView / turns lookup
  │     → 当前 Team 卡失去 member/project 归属，执行流回顶层或重复
  └─ 应在 EA-2 correlation 已 Wire、TS-4 consumer 已替换后删除相交字段

TS-2：Team activity overlay
  └─ 与 EA-2 数据协议独立，但与 EA-3 同改 App composition / Inspector，代码上要串行

EA-5 / TS-1：共同 presentation + frozen compat 基础设施
  └─ 同时解锁 External 历史展示、TS-3 Subagent 卡与 TS-4 Team 卡
```

EA-2 的正确产物不能只是“External task 多一个 `member` 字段”。它至少要让 Team owner 在不读取
ExternalTaskView 的情况下，按稳定 work item / member identity 取得一次执行的 presentation evidence。
可以由 Work delegated-execution slot 返回 owner-signed correlation/reference，再由 Team 把它封进自己的
presentation payload；不能让 App 或 Host 同时 import 两个 owner 做 join。

并行冲突范围：

| 纵切 | 可并行对象                                          | 必须避开的同改热点                                                               |
| ---- | --------------------------------------------------- | -------------------------------------------------------------------------------- |
| TS-1 | EA-2、Team UX 初稿                                  | 与 EA-5 必须合并为同一通用 presentation 协议，不得平行实现                       |
| TS-2 | EA-2                                                | `AppWorkspace.tsx`、`ConversationInspector/Monitor`、surface bridge 与 EA-3 串行 |
| TS-3 | EA-2、TS-2 owner 文件                               | `AppTranscript.tsx`、transcript model/types 与 TS-4/EA-3 串行                    |
| TS-4 | TS-2 在 Team owner 内会冲突；更适合 TS-2 落地后继续 | `member-turns.ts`、`AppTranscript.tsx`、External lookup 必须在 EA-2 后统一改     |
| TS-5 | 无；它是收口刀                                      | App package/alias/ownership gate 与所有 App 清退分支串行                         |

## 9. Red / Wire / 删除 / 变异矩阵

| 断点                   | 有区分力的 Red                                          | Wire 证据                                     | 删除证据                           | 建议变异                                            |
| ---------------------- | ------------------------------------------------------- | --------------------------------------------- | ---------------------------------- | --------------------------------------------------- |
| Team activity owner 化 | 换 scope 不串板、member-ref 解码、DAG/phase、topic 重连 | owner topic 穿 Host/App broker 到 iframe      | App activity/store/control/UI 全删 | `pending + 未满足 dependsOn` 错映为 pending；必须红 |
| cursor / blackboard    | `__proto__`、cursor 后退、增量失败重试                  | 写板/成员收场后 owner topic 更新 UI           | App 不再解释工具名或维护 board     | `>` 改 `>=`；未读测试必须红                         |
| Subagent transcript    | 实时/历史/失败/乱序/去重/执行记录授权                   | receipt/handle → owner card + replay evidence | App 无 subagent row/session-id     | 把 report status 当 completed；历史失败用例必须红   |
| Team member transcript | 乱序、失败原因、同成员多拨、缺 started 历史             | EA-2 correlation → Team owner card            | App 无 member row/member-turn join | 错 workItem correlation；唯一显示/归属用例必须红    |
| frozen compat          | 插件禁用、旧字节、generation 变化、篡改 handle          | materialized receipt + fallback 重放          | App 无 legacy owner switch         | 删除 receipt owner 校验；安全用例必须红             |

## 10. 完成判据与实施顺序

建议顺序：

1. TS-1 与 External EA-5 合并完成通用 presentation / compat 基础设施；并行产出 Team 活动 overlay
   的事前 UX 初稿；
2. EA-2 先把 Team ↔ External 的执行关联从 Host/App join 收回 owner slot；
3. TS-2 完成 Team activity owner topic + overlay，删除 App 黑板/activity 链；
4. TS-3 完成 Subagent transcript-card；
5. TS-4 完成 Team member transcript-card 并消费 EA-2 correlation；
6. TS-5 清零 App 的 owner switch、DTO、组件、依赖与 alias。

最终验收不是“App 不 import 两个包”，而是同时满足：

- 新增 Team/Subagent surface 或事件呈现不改 App；
- App 不解释 owner 事件、工具、control、topic、成员引用、游标或派生 session id；
- owner 禁用、卸载、generation 变化和旧历史仍有封存 fallback；
- Team 活动、Team 成员卡、Subagent 卡与执行记录都有真实生产 Wire；
- External Agent 任务 DTO 不再参与 Team 卡归属；
- App 的 Team/Subagent package dependency、alias、DTO/store/component 与专用测试夹具全部归零。
