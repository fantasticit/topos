# 硬切 C4（Work）/ C5（Subagent）诊断

> 日期：2026-10-07 · worktree `feat-plugin-hardcut-decisions` @ `13681913`（叠在 PR #234 上）
> 依据：design §23（最高优先级）、§8、§15 中仍有效的当前会话条款；tasks §10.8 / §10.9；
> 台账 Work / Subagent 两行；`plugin-work-next.md`、`team-subagent-app-gap.md`。
> 只做诊断：没改代码、没提交、没跑全量测试。行号以本 HEAD 为准。

## 0. 结论

1. **`protocol/work.ts`、`work-sync.ts`、`subagent.ts` 一个字节都不属于「纯 v1 历史」**。三份都是
   当前生产路径正在写的线上本体：`plugin-work/src/publish.ts:158,168`（`workSnapshotEvent` /
   `diffWorkItemViews`）、`runtime.ts:625`（`workFocusEvent`）、`plugin-subagent/src/suite.ts:158,303,310`
   （`subagent{Started,Status,Report}Event`）。会话事件 `work.injected`（`plugin-work/src/view.ts:493`）
   和 `subagent.report`（`plugin-subagent/src/report.ts:132`）也是**当前写入**的。B1 删不了它们，
   C4/C5 必须把它们迁成 owner 的 `plugin.<pluginKey>.*` 事件；B1 只能删掉它们**身上的 v1 解释层**（见 §1）。
2. **台账里写的「Host 工作项 RPC / 运行胶水」在生产代码里不存在**。Host `src/` 中 Work 的命中是 0，
   台账记的 H=22 全部来自测试和 `package.json` / `vitest.config.ts`。Host 生产代码里真正剩下的是
   Subagent（以及 Team）的**派生会话识别**：`session-logs.ts:20-21,67-72,255-320`。
3. **C4 与 C5 的大头都在 App 和 Core 的观察层，不在 Host**。App 里有三套 owner 状态机：工作项
   转录卡、活动面板（task / subagent / member 三方合并），以及子代理卡加执行记录弹窗。Core 里是
   `SessionEvent` 联合、重放投影、统计和归属、拦截器座次表。
4. **生产 Wire 缺 8 个通用原语（G1–G8，见 §3）**，没有一个是 C4 或 C5 能独占的：G1（带键描述符）、
   G2（活动摘要）、G6（拦截器座次）、G7（工具摘要）同时被 C2/C3/C6/C7 需要。建议拆成一个独立前置
   小片 **G**，否则 C4/C5/C6 会各造一份。
5. **App 层上 C4 与 C6 互相咬住**：`team-activity-data.ts`、`TeamActivityPanel.tsx` 直接消费
   `WorkItemView` 和 `work.delta`。所以 C4 只能先让 App 临时改从 owner 的浏览器安全子入口 `./wire` 取类型；
   这条临时 import 由 C6 消掉。在这之前 Work 行不得标为关闭。
6. 关闭判据「删包后构建通过」对 Work 要**按依赖闭包执行**：`subagent / team / workflow / context /
memory / external-agent` 的 `package.json` 都依赖 `@topos/plugin-work`，单删 work 根本建不起来。

## 1. 当前在写 vs 纯 v1 历史（Core）

| 位置                                                                                                                                                                                   | 性质                                                                          | 处置                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `protocol/work.ts` 全文（306 行；`WorkItemView`、`work.delta/focus` 及其构造器）                                                                                                       | **当前在写**                                                                  | C4 迁入 `plugin-work/src/wire/view.ts`                                                                  |
| `protocol/work-sync.ts` 全文（`diffWorkItemViews` / `applyWorkDelta`）                                                                                                                 | **当前在写**（publish.ts、App work-tree.ts:25）                               | C4 迁入 `plugin-work/src/wire/sync.ts`                                                                  |
| `protocol/subagent.ts` 全文（284 行）                                                                                                                                                  | **当前在写**；其中 `mode:'continuable'` 闭集（:44-63 后记）**只服务 v1 历史** | C5 迁入 `plugin-subagent/src/wire.ts`，同时删掉 `continuable` 和 `isRootSubagent`（只有 core 测试在用） |
| `protocol/events.ts:13-14,426-437,492-496`                                                                                                                                             | 当前联合成员                                                                  | C4/C5 删除（注意与 B1 改 KNOWN 表冲突，见 §9）                                                          |
| `protocol/index.ts:19,21`                                                                                                                                                              | 导出                                                                          | C4/C5 删除                                                                                              |
| `protocol/version.ts:75-118,175,203-205,252-275,327-363` 次版本史                                                                                                                      | **纯 v1 历史**                                                                | B1 改写                                                                                                 |
| `session/types.ts:192-197`（`WorkInjectedEvent`）、`:213-246`（`SubagentReportEvent`）、`:273,275`                                                                                     | **当前在写**                                                                  | C4/C5 改为 `ExtensionEvent`（见 §4.2 / §5.2）                                                           |
| `session/index.ts:52`、`index.ts:275,485-494`、`extension/index.ts:54-62,165`                                                                                                          | 导出与注释                                                                    | C4/C5                                                                                                   |
| `session/replay.ts:106-140`（`subagent.report` → AgentEvent）                                                                                                                          | 当前会话的重放投影                                                            | C5 删除，改由封存的 `uiPresentation` 走 `persistentUiEvents`（`replay.ts:295-320`，已存在）             |
| `session/model-visible.ts:279-283`                                                                                                                                                     | 注释                                                                          | C4/C5                                                                                                   |
| `observability/replay.ts:283-320` `legacyNativeEntryOf`                                                                                                                                | **v1 canonical fallback**                                                     | **B1 删除**                                                                                             |
| `observability/types.ts:341,446`（`'work'`）、`:361,516`（`'subagent-report'`）                                                                                                        | 当前插件 `replayEntry` 还在产出这两档                                         | C4/C5：改走 `kind:'other'` + `extensionPayload`（`replay.ts:470-490` 已存在）                           |
| `observability/replay-entry-validation.ts:212-221,293`                                                                                                                                 | 同上                                                                          | C5 删除（Work 那一档同理由 C4 删）                                                                      |
| `observability/stats.ts:298-303`、`types.ts:105-109` `SubagentStats`、`index.ts:42`                                                                                                    | 当前统计                                                                      | C5 → G5                                                                                                 |
| `observability/segments.ts:167,209,239-243`、`inspect.ts:65-87,132-142`、`types.ts:240-290`（`CHILD_ATTRIBUTIONS:'report'`、`ChildRunUsage.subagentId`、`ChildSessionLog.subagentId`） | 「派生运行类型」本体                                                          | C5 → G4                                                                                                 |
| `composition/interceptors.ts:91,119-125` `RUN_INTERCEPTOR_ORDERS['work-injection'/'subagent-inbox']`                                                                                   | 领域键                                                                        | G6（与 C1/C2/C3 共用）                                                                                  |
| `composition/agent-extensions.ts:41`、`agent.ts:76,178,272`、`catalog.ts:8,20,165`、`prompt-vars.ts:30`                                                                                | 点名注释                                                                      | C5 清理（台账 C=12 主要是这些）                                                                         |

`protocol/member.ts`、`session/types.ts:248-267`（`member.wakeup`）、`replay-entry-validation.ts:222-226,294`
属于 **C6**，但必须照 C5.2 的同一模式迁，不要另起一套。

## 2. 平台五包扫描（按领域字节，不按包名）

扫描口径：事件名、DTO 字段、工具名、assignee 键、session-id 记号、owner 包名。

**Host（生产）**

- `session-logs.ts:20-21,67-72`（`childSessionIdOf/isChildSessionId` + Team 的 `memberSessionIdOf`）、
  `:255-320`（`directChildOf` / `childLogsOf` 抠出 `subagentId`）→ G4；
- 消费者（无需改语义，只换成通用函数）：`plugin-platform.ts:2,32`、`session-order.ts:12,72`、
  `session-list.ts:5,33`、`archived-tasks.ts:6`、`diagnostics/sessions.ts:5-8,59,115`、
  `observability-rpc.ts:28,193`、`host.ts:537`（注释）；
- `package.json:43,49`、`vitest.config.ts:20,23,89,90`；
- `external-output-files.ts:79` 的 `workItemId` 属于 External Agent（C8），不在本片范围。

**Host（测试，迁 `plugin-acceptance/test/host/`）**：`capabilities`、`plugin-data-scopes`、`summon-capability`、
`team-start-next-run`、`subagent-dispatch-confirm-wire`、`child-session-hidden`、`observability-rpc`、
`session-not-stranded`、`prebuilt-expert-persona`、`prebuilt-team-charter`、`agent-delegate`、
`external-files-live`、`member-external-task`、`external-conversation-member-frame`、`package/dependency-audit`。
`kernel-plugin-wire.test.ts` 由 **A1 删除**。

**CLI**

- `view/translate.ts:21-23,271-365,460-465`（子代理 status/report 的专用行）→ G8；
- `report/redact.ts:309`（`work.injected`）、`:343-365`（`subagent.report`）→ 类型离开 core 后
  编译期穷举表自然删掉，由 `extension` 那一键（`:390-405`）接住；
- `commands/config.ts:43` `ENV_KEYS.subagent`（死键，门闩已改读 manifest 的 `environmentKey`，
  见 `plugin-enabled-policy.ts:10-16`）→ 删除，`acceptance/test/cli/capability-wiring.test.ts:308` 改用字面量；
- 点名注释：`runtime-plugin-wiring.ts:109`、`runtime-capabilities.ts:93`、`expert-team.ts:58,69`、`plain.ts:63`；
- `package.json:43`、`vitest.config.ts:71`；
- 测试：`commands/replay`、`report/redact`、`view/translate`、`commands/plain`、`commands/derived-writable-roots`
  （引 `SUBAGENT_CONFIG_KEY`）、`render/prompt.test.tsx:307`（注释）、`package/dependency-audit`。

**App（生产）**

- Work 转录：`model/transcript/transcript-work.ts`（整份 264 行）、`transcript-model.ts:27,255-260`、
  `transcript-types.ts:8,49,85,180`、`ui/transcript/TaskListCard.tsx`（整份 199 行）、`AppTranscript.tsx:81`；
- 工作项树状态：`model/activity/work-tree.ts`（整份）、`conversation-work-tree.ts`（整份）、
  `app/composition/live-state.ts:7,90-100,289,584,636`、`AppWorkspace.tsx:213`、`conversation-selection.ts:3,11`、
  `ConversationWorkspace.tsx:28,63,356`、`ConversationInspector.tsx:17,174,199`、`ConversationMonitor.tsx:15,22,30-32,66-68,105-107`、
  `conversation-monitor-model.ts:3,15,21`；
- 活动面板：`model/activity/active-dock.ts:34,46,52,182-206`、`ui/activity/ActiveDock.tsx:1,37`、`dock-shell.ts`；
- Subagent 转录：`transcript-subagent.ts`（整份）、`transcript-model.ts:25,205-209`、`transcript-groups.ts:69,130`、
  `ui/transcript/ProcessCard.tsx:4,9,34,63-64,135,165,207-215,375-386`、`AppTranscript.tsx:54,208,372-374`；
- 执行记录：`model/transcript/subagent-log.ts`（`childSessionIdOf` 的 import 在 :26）、`app/composition/subagent-log.ts`、
  `use-root-derivations.ts:7,126-132`、`AppWorkspace.tsx:59,391,549`、`ConversationWorkspace.tsx:19,62,314`、
  `ui/transcript/SubagentLogView.tsx`（整份）；
- 工具摘要：`model/transcript/tool-input.ts:135-166`（`subagent_*` 与 `work_*`）→ G7；
- 诊断：`features/diagnostics/model/session-replay-view.ts:42,61,75`、`profile-stats.ts:72,205,220`、
  `ui/ProfileCenter.tsx:209` → G5；
- assignee 词表：`transcript-work.ts:56-59`、`active-dock.ts:183,204-206`（`topos.subagent` / `topos.team.member`）；
- `package.json:57`、`vitest.alias.ts:84-94`；
- **跨片**：`features/external-agent/data/port.ts:40` 读 `work.delta`（归 C8）；`team-activity-data.ts:44,59,81,654`、
  `TeamActivityPanel.tsx:58,275`、`team-experts.ts:1,24,81`、`member-turns.ts:27,58,96,103`（归 C6，但会被 C4 改坏）。

**`@topos/ui`（不在五包内，但 4.10a 点了名）**：`shared/lib/process-names.ts:31-34,50-52`（工具标签表）
**归 B1**（它是 v1 无回执记录的旧展示 fallback）；`:109,145-150` 的 `ASSIGNEE_LABELS` 归 C4/C6，
见 §10 第 3 条风险。

**Desktop**：零命中。

## 3. 缺的通用原语与最小设计

所有原语都只认插件 id、键、闭集枚举，不认 work / subagent / team 这些词。

- **G0 事件命名**：引入 `pluginEventType(pluginId, local) = "plugin." + pluginKeyOf(pluginId) + "." + local`，
  住在 `@topos/plugin-contract`。现在 `extensionEventType` 拼的是 `topos.work.job-settled` 这种形态
  （`plugin-work/src/display.ts:50`），和 §15 / §23.3 不一致。**谁先落谁定，B1 最合适。**
- **G1 带键描述符**（`core/protocol/presentation.ts:48-118`）：给 `ExtensionDisplay` 加
  `key?: string`；App 的 `applyForeign`（`transcript-foreign.ts:120-160`）按 `(unknownType 前缀 owner, key)`
  原位替换行，不再按 seq 新开一行。再加 `absorbsToolCallId?: string`，用来隐藏被吸收的派发工具卡，
  替代 `transcript-groups.ts:69,130` 的 `subagent_start` 特判。`DisplayItem` 加一个闭集
  `mark?: 'done'|'running'|'blocked'|'pending'|'failed'`，复刻 `TaskMark`。规则：`plugin.*` 前缀但不带
  `display` 的帧只记 seq、不出行，否则 `delta` 帧会在转录里刷成未知行。
- **G2 活动摘要**：给 `ExtensionDisplay` 加 `activity?: { kindLabel; statusLabel?; tone?; progress?: {done,total} }`。
  `active-dock.ts` 改成对「带 activity 的描述符行」做通用投影，`DockItem.kind` 闭集改为不透明字符串。
  依赖格（`DockDepends`）是 Team 活动设计的内容，归 C6；C4 期间由 Work 描述符的 item `tag` 承载等价文字。
- **G3 派生会话执行记录入口**：描述符块加 `{ kind: 'derived-session'; sessionId; label }`。App 用
  通用 `DerivedSessionLogView`（由 `SubagentLogView.tsx` 去 owner 化而来）打开它。Host 的 `session.replay`
  对这种入口要校验 `parseDerivedSessionId(id).parent === 当前会话`，并且 owner 必须等于描述符所属插件。
  App 不再知道派生规则。之所以不走 iframe 的 `transcript-card` 加签名 handle：4.6a / 4.6b 未完成，而
  §23 撤销了历史兼容回执，这条路的成本只剩它的安全收益；在主 realm 渲染、Host 做结构校验已经足以
  挡住「任意会话重放」。
- **G4 派生会话身份**（`core/session`，领域中性）：`derivedSessionIdOf(parent, pluginId, localId)`，
  用唯一保留记号，例如 `--d.<pluginKey>.`；配套 `isDerivedSessionId` 和 `parseDerivedSessionId`。
  `ExtensionEvent` 加封存字段 `derivedSessionId?: string`，表示「本事件为该派生会话作证」。
  `inspect.ts` / `segments.ts` 改扫这个字段，`CHILD_ATTRIBUTIONS:'report'` 改名 `'attested'`，
  `subagentId` 字段改名 `localId`。Subagent 和 Team 的 session-id 函数都委托给它。
- **G5 事件计量**：`ExtensionEvent` 加封存字段 `metric?: { key: string; label?: string }`；`SessionStats`
  加 `metrics: Record<key,{count, labels: CountMap}>`，替代 `SubagentStats`。manifest 声明
  `metrics[key].title`；ProfileCenter 按 key 渲染，文案不变（「Agent · 子代理共 N 次」由 manifest 提供）。
- **G6 拦截器座次**：`RUN_INTERCEPTOR_ORDERS` 的领域键改成中性相位，例如
  `collect:10, mask:20, compact:25, inject-1/2/3:30/40/50, remind:70, estimate:60`，owner 自己选相位。
  这一步同时动 C1/C2/C3/C4/C5 的引用。
- **G7 工具调用摘要**：在 manifest 工具展示 descriptor 上加 owner 侧的 `summarize(input) → string`，在插件
  realm 里执行，结果封存进 `ToolPresentationReceipt.uiPresentation.summary`（`protocol/tool-presentation.ts:12-40`）。
  App `tool-input.ts` 的 `SUMMARIES` 表随后删除。Workflow 台账里已记过同一缺口；Memory 和 Artifact
  的条目也在同一张表里。
- **G8 CLI 通用扩展行**：`view/translate.ts:41-65` 的 `unknownEventView` 改规则：`plugin.*` 事件有
  `payload.message` 就按 `payload.level` 打一行，没有就静默；只有非插件命名空间的未知事件才打
  「不认识的事件」。

## 4. C4 Work：分子提交

- **C4.1 wire 迁入 owner**
  - 移动：`core/protocol/{work,work-sync}.ts` → `plugin-work/src/wire/{view,sync}.ts`；
  - 新增：零依赖的浏览器子入口 `./wire`（照 `plugin-subagent/src/session-id.ts` 的先例，加零 import 守卫用例）；
  - 删除：`events.ts`、`index.ts` 里的对应行；
  - 改 import：`publish.ts:17-18`、`runtime.ts:40`；
  - App 的 `work-tree.ts:25`、`ConversationInspector.tsx:17` 等 8 处 `WorkItemView` import 暂时改指 `@topos/plugin-work/wire`。
    **这是有意保留的过渡 import**，台账 A 列不归零。
- **C4.2 事件改名**
  - `work.delta` / `work.focus` 改成 `pluginEventType('@topos/plugin-work','delta'|'focus')`，走 `$unknown`；
  - `job-settled` 改用 G0；
  - App 的 `live-state.ts:636`（`foldWorkFrame`）和 `external-agent/data/port.ts:40` 改按新类型识别（后者与 C8 协调）。
- **C4.3 会话事件**
  - `work.injected` 改成 `{type:'extension', extType: plugin.<key>.injected, modelProjection:{kind:'operation', …user text}, uiPresentation:{kind:'none'}}`；
  - 改写 `view.ts:493` 和幂等指纹（「最近一条仍可见的注入正文」要改读 extension）；
  - 删除 `session/types.ts:192-197,273`、`session/index.ts:52`、`index.ts:275`、`extension/index.ts:62`，
    以及 `events.ts`（plugin-work）里旧原生类型的投影注册；
  - `replayEntry` 改产 `kind:'other'` + `extensionPayload`；删除 `observability/types.ts:341,446`；
  - CLI `redact.ts:309` 随之删除。
- **C4.4 转录卡**
  - owner 在 runtime 里按 run 维护整棵树，每次变化发一条带 `key=run:<runId>` 的 tasklist 描述符
    （G1 items + mark，`state` 写成 `3/7`，`initiallyExpanded` = 是否在跑）；`work.focus` 改为 owner 在描述符里标记焦点项；
  - 删除 App 的 `transcript-work.ts`、`TaskListCard.tsx`、`transcript-model.ts:27,255-260`、`GuiRowKind 'task'`
    及 `transcript-types.ts` 中的 Work 字段、`AppTranscript.tsx:81` 的分支；
  - 工作项卡上的锚点 `data-dock-card-tasks` 改成 G2 通用锚点。
- **C4.5 活动面板**：G2 落地后，Work 描述符带上 `activity` 和 `progress`；`active-dock.ts` 删掉 `'task'` 分支和
  `topos.subagent` / `topos.team.member` 映射。member 分支留给 C6，subagent 分支留给 C5。
- **C4.6 工具摘要**：G7 落地后，`work_*` 四件工具在 owner 侧给出摘要；删除 `tool-input.ts:149-166`。
- **C4.7 收尾**
  - `interceptors.ts:123` 换成 G6 相位；
  - 删除 Host `package.json:49`、`vitest.config.ts:20,89`、CLI `runtime-plugin-wiring.ts:109` 注释；
  - Host 测试迁走（§6）。

## 5. C5 Subagent：分子提交

- **C5.1 wire 迁入 owner**：`core/protocol/subagent.ts` → `plugin-subagent/src/wire.ts`，同时删除
  `continuable` 和 `isRootSubagent`。改 `suite.ts:27-32` 的 import，删除 `events.ts` / `index.ts` 中的对应行，
  删除 `core/test/protocol/subagent-events.test.ts`（契约改到 owner 测试里）。
- **C5.2 卡片 owner 化**：owner 发布单一键（`key = subagentId`）的描述符，在 started / status / report
  三个时刻**各发一张完整卡**。owner 是唯一且有序的生产者，App 侧的乱序合并（`transcript-subagent.ts`）因此不再需要。
  `absorbsToolCallId` 取派发调用的 callId，需要在 `suite.ts:158` 拿到工具上下文的 callId。卡片里带 G3 的
  执行记录块，带 G2 的 activity。
- **C5.3 报告事件**
  - `subagent.report` 会话事件改成 `extension`：`modelProjection` 是 `report.ts` 的全文包裹，
    `uiPresentation` 封存历史卡描述符，`derivedSessionId`（G4）、`metric:{key:'dispatch', label: expert}`（G5）；
  - 删除 `session/types.ts:213-246,275`、`replay.ts:106-140`、`extension/index.ts:54-61`、
    `stats.ts:298-303`、`types.ts:105-109,240-290` 的领域字段、`segments.ts:209-243`、`inspect.ts:65-87`、
    `replay-entry-validation.ts:212-221,293`、`types.ts:361,516`；
  - CLI `redact.ts:343-365` 随之删除。
- **C5.4 派生会话**
  - G4 落地；`plugin-subagent/src/session-id.ts` 和 **Team 的 `memberSessionIdOf`**（同一提交，事先通知 C6）
    都委托给 `derivedSessionIdOf`；
  - Host `session-logs.ts:20-21,60-72,255-320` 改用通用函数，删掉对两个 owner 包的 import；
  - 删除 Host `package.json:43`、`vitest.config.ts:23,90`。
- **C5.5 App**
  - 删除：`transcript-subagent.ts`、`model/transcript/subagent-log.ts`、`app/composition/subagent-log.ts`、
    `use-root-derivations.ts:126-132`、`AppWorkspace.tsx:59,391,549`、`ConversationWorkspace.tsx:19,62,314`、
    `AppTranscript.tsx:54,208,372-374`、`ProcessCard.tsx` 中的 subagent 分支、`GuiRowKind 'subagent'`、
    `transcript-groups.ts:69,130`、`active-dock.ts` 中的 subagent 分支、`tool-input.ts:135-141`（G7）；
  - `SubagentLogView.tsx` 改成通用 `DerivedSessionLogView`（G3）；
  - 诊断页：`session-replay-view.ts:42,61,75` 走通用 `other`；`profile-stats.ts` 和 `ProfileCenter.tsx:209` 走 G5；
  - 删除 `package.json:57`、`vitest.alias.ts:84-94`；
  - 改 `test/package/dependency-audit.test.ts` 的允许项。
- **C5.6 CLI**
  - G8 落地；owner 的 status / report 描述符带 `message` 和 `level`，内容逐字等于今天 `translate.ts:273-365` 的产出；
  - 删除 `translate.ts:21-23,271-365,460-465` 和 `config.ts:43`；
  - 删除 `package.json:43`、`vitest.config.ts:71`。
- **C5.7 收尾**：`interceptors.ts:125` 换成 G6 相位；清理 core 的点名注释（§1 末行）。

## 6. 测试删改与新增（Red → Green → Wire）

**迁走（整份搬，行为断言不放宽）**

| 原位置                                                                                                                                                                                                    | 迁到                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `core/test/protocol/{work-events,work-depends,work-waiver}.test.ts`，以及 `increments` / `events.test.ts` 中 work 相关的 it                                                                               | `plugin-work/test/wire/*`                                |
| `core/test/protocol/subagent-events.test.ts`、`session/replay.test.ts` 中 subagent 的 it、`observability/{stats,inspect,replay,replay-entry-validation}.test.ts` 中 subagent / work 的 it                 | owner 测试；只剩中性的 G4/G5 契约留在 core               |
| App 的 `transcript-work-one-card`、`work-focus`、`work-title-lookup`、`delta-interleave`、`integration/work-tree`、`work-blocked-ref`、`conversation-work-tree`，以及 `active-dock-*` 中 task 的 it       | `plugin-work/test/display/*`：断言描述符结构，不断言 DOM |
| App 的 `subagent-{name-visible,still-running,failure-reason,dispatch-single-block,log-view}`、`integration/subagent-history-projection`、`app/composition/subagent-log`、`process-card` 中 subagent 的 it | `plugin-subagent/test/display/*`                         |
| Host 测试（§2 清单）                                                                                                                                                                                      | `plugin-acceptance/test/host/`                           |
| CLI 的 `view/translate`、`commands/replay`、`commands/plain` 中 subagent 的 it                                                                                                                            | `plugin-acceptance/test/cli/`                            |

**App 只留**：G1/G2/G3 通用渲染契约，用合成 owner 夹具（`fixture.plugin.example` 这类中性 id）。

**gallery**：`app-preview.tsx`、`sections-transcript.tsx` 改用合成描述符；`team-board-preview.tsx` 留给 C6。

**新增 Red**

- (a) 在 App 里注入一条带 key 的 `plugin.*` 描述符，第二帧必须替换第一帧而不是新增；
- (b) 不带 display 的 `plugin.*` 帧在 App 和 CLI 都不出行；
- (c) `derivedSessionId` 的父会话不符时，`session.replay` 拒绝；
- (d) G4：孙子会话不得被重复归属。照搬 `session-logs.ts:257-266` 那条推理写用例；
- (e) G5：metric 跨会话合并，结果不随顺序变化；
- (f) owner 的 `injected` extension 在禁用插件后仍按封存的 `modelProjection` 进入模型，并且回放结果不变；
- (g) G7：摘要封存后，owner 撤销不改变回放；
- (h) Work 依赖闭包整体删除后，平台五包构建通过。

**Wire**：`acceptance/test/host/work-presentation-wire.test.ts` 和 `subagent-presentation-wire.test.ts` 已经存在，
扩成真实 catalog → 运行 → 描述符帧 → App 转录 → 回放四段。另加 `derived-session-replay-wire.test.ts`。

**变异**（只针对新增的门禁和安全逻辑）：

- 把 G3 父会话校验改成恒真，(c) 必须红；
- 把 G4 的 `tail.includes(mark)` 删掉，(d) 必须红；
- 让 G1 的 key 比较忽略 owner，跨 owner 撞键用例必须红。

## 7. 关闭判据验证命令（§23.4 四件）

```bash
cd /Users/custw/Documents/code/topos-worktrees/<C4|C5 worktree>
P="packages/topos-core packages/topos-host packages/topos-app packages/topos-cli packages/topos-desktop"
G="--glob !**/dist/** --glob !**/node_modules/** --glob !**/target/**"
# ① 平台五包静态引用为零（领域字节，不只扫包名）
rg -n -P "@topos/plugin-work(?![a-z0-9-])|work\.(delta|focus|injected)|WorkItemView|WorkView(Status|Scope)|applyWorkDelta|diffWorkItemViews|work_(create|update|waive|query)|'work-injection'|kind: 'work'|TaskListCard" $P $G
rg -n -P "@topos/plugin-subagent|subagent\.(started|status|report)|Subagent(Started|Status|Report|View|Stats|Event)|subagent_(start|wait|experts)|childSessionIdOf|isChildSessionId|--sub-|'subagent-inbox'|'subagent-report'|subagentId|SubagentLog" $P $G
# ② 删包构建（临时 worktree；Work 按依赖闭包删）
git worktree add /tmp/c4-drop HEAD && cd /tmp/c4-drop && rm -rf packages/topos-plugin-{work,subagent,team,workflow,context} \
  && pnpm install --offline && pnpm --filter @topos/core --filter @topos/host --filter @topos/app --filter @topos/cli typecheck build
# ③ 空 catalog（当前 acceptance 下不存在 empty-catalog 用例，须由首个关闭片或 D1 新建）
pnpm --filter @topos/plugin-acceptance exec vitest run test/host/empty-catalog test/cli/empty-catalog
# ④ owner 行为
pnpm --filter @topos/plugin-work exec vitest run && pnpm --filter @topos/plugin-subagent exec vitest run
```

Subagent 的删包闭包是 `{subagent, team, workflow}`，外加 acceptance 里对它的 import。注意：第一条 rg 在 C6
落地前仍会命中 App 的 Team 文件（`team-activity-data.ts` 走 `./wire` 的过渡 import），所以 **Work 行必须等 C6
完成后才能改为关闭**。

## 8. 界面改动与 UX 初稿

- 目标是**视觉严格等价**：工作项清单卡、子代理卡、执行记录弹窗、活动面板条目、ProfileCenter 计数，
  层级、文案、折叠、焦点、加载与失败态全部不变；
- G1 的 `mark` 和 G2 的 `activity` 只是把现有专用卡的表达力搬进通用描述符，外壳都是 `ProcessShell`
  （`PresentationCard.tsx:3,34`），等价可行。每个子提交在 change 的 design 里附**前后截图并注明「前后截图等价」**：
  亮暗两套，加运行中、完成、受阻、失败四态，加执行记录弹窗的 loading / ready / failed；
- 下面三种情况任一出现，都要**先补 UX 初稿再实现**：截图有任何差异（通用 items 画不出 `TaskMark`
  的转圈或惊叹号；`PresentationCard` 的抬头与 `ProcessCard` 子代理变体版式不同）；执行记录入口从
  卡内改到别处；活动面板的依赖格措辞改变；
- 不新增 iframe surface，所以不触发 §12 的隔离 surface 设计。

## 9. 先后、并行与冲突

```text
A1 ─┐
B1 ─┼─> G（G0–G8 通用原语，含 App/CLI 渲染）─> C4.1–4.3 ∥ C5.1–5.3（Core/Host/CLI 可并行）
    │                                         └> C4.4–4.7 ─> C5.5–5.7（App 串行：共享 AppTranscript/ProcessCard/active-dock）
    └─> C5.4（G4，触 Team session-id）须先于 C6 的 Host 改动
C6 依赖 C4 ./wire 与 C5.4；C6 落地后才能关 Work 行
```

- 两片在 Core/Host/CLI 层文件基本不重叠，可以并行。**App 层必须串行**（C4 → C5），因为两片都要改
  `transcript-model.ts`、`AppTranscript.tsx`、`active-dock.ts`、`transcript-types.ts`；
- **B1**：
  - B1 只删 `observability/replay.ts:283-320`、`version.ts` 次版本史、v1 codec 和 fixture
    （`core/test/integration/fixtures/sessions/main/*`、`expected/main-full.json`）、`@topos/ui` 的工具标签表；
  - B1 **不得**把 `work.injected` / `subagent.report` / `member.wakeup` 当作 v2 原生事件保留或改写，
    也不要重写 `events.ts:426-437,492-496`。最好在 B1 里先落 G0；
  - **v2 发布节奏风险**：B1 发版以后、C4/C5 落地以前产生的 v2 会话，里面是原生
    `work.injected` / `subagent.report`。C4/C5 一改名，这批会话就读不出这两类事件了。要么 C4/C5/C6 合并后再发 v2，
    要么明确声明开发期会话可以丢；
- **A1/A3**：`host/test/kernel-plugin-wire.test.ts` 由 A1 删除；`core/src/composition/kernel-plugin-contrib.ts:79` 的
  `plugin.<sanitize>` 由 A3 删除；G0 不要复用它；
- **C1/C2/C3/C7**：G6（座次表）、G7（`tool-input.ts` 里有 `memory_*`、Artifact 等的摘要）、G1（描述符扩展）
  都是共享的。G 片之后，各片只改自己那一行；
- **C6**：§11 列的所有接口；`member.wakeup` 必须照 C5.3 的模式迁；
- **C8**：`external-agent/data/port.ts:40`、`member-turns.ts`、`external-output-files.ts:79`；
- **D1**：`CAPABILITY_BLOCKS` / `host-capabilities`、`package.json` 依赖、vitest alias 的最终归零归 D1；
  本片只删自己那几行。

## 10. 风险

1. **G1 的「无 display 的 `plugin.*` 帧静默」规则**一旦漏掉，`delta` 帧会在 App 转录里刷成成排的未知行，
   在 CLI 里刷成「收到本端不认识的事件」。要用 (b) 号用例锁住。
2. **owner 侧描述符要折叠整棵树，帧会变大**：每次变化都发一张完整清单卡，抵消了 `work.ts` 头注释里
   论证过的增量收益。缓解：转录卡只收本 run 的项（当前 `resetRows` 本来就只为见过的项建行）；整树增量
   仍然由 `delta` 承载，只给 Team 面板用。上线前要实测一个 100 项的树。
3. **`ASSIGNEE_LABELS` 里的裸 `subagent` / `member`**（`process-names.ts:130-150`）服务的是 `<ws>/work/`
   里改造前落盘的工作项。这不是会话协议，§23.3 没有覆盖它。**需要裁决**：要么删除并在 owner store 读取时
   迁移，要么保留在 owner 里。不能留在 App/UI。
4. **G3 的安全性依赖 G4 的 id 结构**：派生 id 必须由 core 生成、插件不能自拼；`parse` 要拒绝伪造的嵌套记号。
5. **G5 改变统计的落盘形态**：老的 `subagent.report` 计数会因 v2 断代而消失。这符合 §23，但 ProfileCenter
   的历史数字会归零，应在发版说明里写明。
6. **App 过渡 import（`@topos/plugin-work/wire`）不能被 `dependency-audit` 当成永久允许项**。允许项要标注
   「C6 删除」，并且 C6 的关闭判据要检查它。

## 11. Team（C6）会受影响的接口

- `WorkItemView` / `WorkViewStatus` / `assigneeRef` / `applyWorkDelta` 从 `@topos/core/protocol` 移到
  `@topos/plugin-work/wire`：影响 Team owner 代码，以及 App 的 `team-activity-data.ts`、`TeamActivityPanel.tsx`、
  `active-dock.ts` 的 member 分支；
- `work.delta` 改名：影响 Team 活动的 live 折叠（`live-state.ts:636`）；
- `memberSessionIdOf` / `isMemberSessionId` 改为委托 G4，Host 不再 import `@topos/plugin-team`（C5.4 同一提交）；
- `ChildSessionLog` 的 `caller` 归属保留；`subagentId` 改名 `localId`；
- `RUN_INTERCEPTOR_ORDERS` 改相位（G6）；
- `active-dock.ts` 的 `'member'` 分支、`transcript-member.ts::workItemIdOfRow` 在 C4 删掉 `transcript-work.ts` 之后
  只剩 Team 自己在用；
- 不变的部分：`WORK_EXECUTOR_SLOT`（§8）、`subagentAssignee` / `./assignee`、`childAgentConfig`、
  `SUBAGENT_DISPATCH_CHOICES`（仍被 acceptance 测试引用）；
- `member.wakeup` 和 `member.*` 帧要复用 G1/G2/G3/G5，不再另开 App 专用 reducer。

## 12. token 预估修正

| 项              | 原估     | 修正               | 理由                                                                               |
| --------------- | -------- | ------------------ | ---------------------------------------------------------------------------------- |
| G（新增前置片） | —        | 1.5–2.5 亿         | 8 个原语加 App/CLI 通用渲染和变异；被 C2/C3/C6/C7 复用                             |
| C4 Work         | 3–5 亿   | 2.5–4 亿（不含 G） | Host 生产代码为零；但 App 的工作项卡和活动面板改造、依赖闭包删包验证比原来以为的重 |
| C5 Subagent     | 2.5–4 亿 | 2–3.5 亿（不含 G） | Core 观察层迁到 G4/G5；执行记录不走 iframe，省下 4.6b                              |
| 合计 C4+C5+G    | 5.5–9 亿 | 6–10 亿            | G 的成本在 C6 里摊回约 1–2 亿                                                      |

## 13. 台账需要同步修正

- Work 行：「host 工作项 RPC/运行胶水」改为「Host 生产代码零引用，残留只在测试与依赖配置」；
  「core 冻结 v1 事件类型/codec 与 canonical fallback」改为「core 承载的是**当前在写**的 wire 与会话事件，
  须由 C4 迁出；v1 解释层（`legacyNativeEntryOf`、`version.ts` 次版本史）由 B1 删除」；
- Subagent 行：同理；补充「派生运行类型」= `observability` 的 `ChildSessionLog/ChildRunUsage/SubagentStats`
  与 Host 的 `session-logs.ts`；
- 关闭判据补一句：「Work 删包按依赖闭包执行；且须待 C6 消掉 App 的 `./wire` 过渡 import」。
