# 硬切 C6 Team 诊断：平台五包 Team 领域知识归零

> 日期：2026-10-07 · 基线：worktree `feat-plugin-hardcut-decisions` HEAD `13681913`（叠在 PR #234 上）
>
> 裁决依据：design §23（最高优先级）、§8、§12、§18；tasks §10.10；ledger `@topos/plugin-team` 行；
> `team-subagent-app-gap.md`（下称「gap 诊断」）。本文只定位，不改代码。
>
> 标记约定：**[A]** = 由 A1/A2/A3 删除；**[B1]** = 由 B1（协议 v2）删除；**[C4]/[C5]/[C8]** = 依赖该片
> 提供的接口；**[本片]** = C6 自己迁出。

## 1. 结论

1. 残留比台账写的大：平台五包里与 Team 相关的生产文件 **core 13 / host 19 / app ≈75 / cli 6 / desktop 0**
   （desktop 只剩 3 处注释）。最重的不是 import，而是 **「召唤（summon）」的闭集 `'team'`**——它让 Host
   的召唤目录、App 的启动台/输入区/斜杠/检视面板全部按 `kind === 'team'` 分支。这条台账里写成
   「gallery/alias」「平台配置兼容」，实际是一整条跨 Host/App/CLI 的业务链。
2. §23.3 删掉了 gap 诊断里最贵的一块（冻结 v1 compat 物化、旧历史 receipt），但**没有删掉事件本体**：
   `member.started/status/progress/report`（agent 帧）与 `member.wakeup`（会话事件）**今天仍由
   `@topos/plugin-team` 写出**（`member.ts:623/740/774/783`、`work-executor.ts:99`、`member-claim.ts:50`）。
   它们必须由本片改名进 `plugin.<pluginKey>.*` 命名空间并迁出 core，不能整体扔给 B1。
3. 有 **4 个通用原语缺口**是硬阻塞（§4 G1–G4），另有 4 个由 C4/C5/C8 提供的接口（G5–G8）。其中 G1
   （转录卡片的实时实例）与 G2（检视面板分区槽）都不是 Team 独有：G1 也被 Subagent/External 需要，
   G2 的另外两个消费者正是 Work（`tasks`）与 Artifact（`artifacts`）。**建议把 G1/G2/G3 抽成 C6 之前
   的共享前置刀**，否则 C3/C4/C5/C8 会各造一份。
4. 修正后预估：共享原语由别片先落地时 **约 5–8 亿**；由 C6 自己承担 G1–G4 时 **7–11 亿**（§11）。

## 2. Core 事件与类型分类（本片 vs B1）

| 位置                                                                                                                                     | 内容                                                                                                                             | 今天是否仍写入                                 | 归属                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/protocol/member.ts:1-319`                                                                                                      | `MemberStarted/Status/Report/ProgressEvent`、四个 builder、`MEMBER_VIEW_STATUSES`、`MemberExecutionRuntime`、`MemberViewName` 等 | **是**（team `member.ts`、`work-executor.ts`） | **[本片]** 整文件迁到 `topos-plugin-team/src/protocol/member-frames.ts`；类型改为扩展帧 `plugin.<key>.member.*`，经既有 `extensionEventType()`（`protocol/events.ts:554`）走 `$unknown` 逃生舱                                                             |
| `core/src/protocol/events.ts:7-12, 438-445, 497-500`                                                                                     | `KnownAgentEvent` 联合与 `KNOWN_EVENT_TYPES` 的四个 member 条目                                                                  | 是                                             | **[本片]** 删除（改名后它们不再是已知类型）                                                                                                                                                                                                                |
| `core/src/protocol/index.ts:22`                                                                                                          | `export * from './member.js'`                                                                                                    | —                                              | **[本片]** 删除                                                                                                                                                                                                                                            |
| `core/src/session/types.ts:245-266, 275`                                                                                                 | `MemberWakeupEvent` 与它在 `ModelVisibleEvent` 联合里的成员                                                                      | **是**（`member-claim.ts:50`）                 | **[本片]** 改写为通用 `ExtensionEvent`（`types.ts:502`，`extType = plugin.<key>.member.wakeup`），写入时封存 `modelProjection: {kind:'operation', operation: message(user,text)}`；类型删除                                                                |
| `core/src/extension/index.ts:60`、`core/src/index.ts:491`                                                                                | `MemberWakeupEvent` 导出与注释                                                                                                   | —                                              | **[本片]** 删除                                                                                                                                                                                                                                            |
| `core/src/observability/replay.ts:312-319`、`observability/types.ts:362,523-528`、`observability/replay-entry-validation.ts:222-226,294` | 闭集 replay kind `member-wakeup`                                                                                                 | 是（读路径）                                   | **[本片]** 删除；改由 Team 已注册的 `memberWakeupReplayEntry`（`plugin-team/src/events.ts`）产出通用条目——**依赖 G8 通用扩展 replay 条目**（与 C4 `work`、C5 `subagent-report`、C2 `memory` 同一个缺口）                                                   |
| `core/src/session/model-visible.ts:276-283`                                                                                              | 「四种类型仍在 types.ts、已冻进 v1」注释                                                                                         | —                                              | **[B1]** 随 v1 冻结条款一起改写                                                                                                                                                                                                                            |
| `core/src/protocol/version.ts:134-137, 191-213, 381-383`                                                                                 | 次版本 12/15/30/31 的 member 历史说明                                                                                            | —                                              | **[B1]** v2 断代时重写版本史                                                                                                                                                                                                                               |
| member/wakeup 的 v1 codec、canonical fallback、owner descriptor 对账、工具 legacy v1 展示 fallback（五个 Team 工具）                     | 历史兼容                                                                                                                         | 否                                             | **[B1]**                                                                                                                                                                                                                                                   |
| `core/src/protocol/summon.ts:38-51`                                                                                                      | `SUMMON_KINDS = ['expert','team']`、`SummonRef`                                                                                  | 是（会话 `team.json`）                         | **[本片]** 改开放形状，见 G4                                                                                                                                                                                                                               |
| `core/src/protocol/work.ts:143-160`                                                                                                      | 注释里点名 `member` / `topos.team.member`                                                                                        | —                                              | **[C4]** 随 Work 协议迁出；本片只要求删注释里的 Team 字面量                                                                                                                                                                                                |
| `core/src/scope/home.ts:57, 168`                                                                                                         | `WorkspacePaths.teams = <ws>/teams`                                                                                              | 是（team node 源、CLI、acceptance）            | **[本片]** 删字段；Team 自己算 `path.join(scope.paths.dir,'teams')`（物理位置不变，零数据迁移）。须与 C2 `memory`、C4 `work` 字段的处理方式一致                                                                                                            |
| `core/src/expert/package.ts:60,76,97,225-263`、`expert/roster.ts`、`composition/expert-packages.ts`、`node/expert-package.ts`            | 专家包格式 `expertType: team` + `teamInfo`                                                                                       | 是                                             | **待裁决，建议保留**：这是专家包**资产格式**（第三方 workbuddy 格式），`kind:'team'` 包的成员被 Subagent 派得动，不依赖 Team 插件。若保留，§23.4 门禁须显式白名单这 4 个文件并在 design §18 记一条理由；若不保留，需要「专家包格式扩展」原语，本片 +1.5 亿 |
| `core/src/expert/index.ts:53-54`                                                                                                         | 注释点名 `@topos/plugin-team` 与 `TeamConfig`                                                                                    | —                                              | **[本片]** 改注释                                                                                                                                                                                                                                          |
| `core/src/composition/kernel-plugin-contrib.ts`                                                                                          | `sanitizePluginId` 一族                                                                                                          | —                                              | **[A]**（A3）。本片命名空间改用 `@topos/plugin-contract` 的 `pluginKeyOf()`（design §4 `p_<base64url>`）                                                                                                                                                   |

## 3. 其余平台残留（按包，file:line → 去向 → 原语）

### 3.1 Host（19 个生产文件，`package.json:44` + `tsconfig.json:18` + `vitest.config.ts:21,91-92`）

| 文件:行                                                                                                   | 现在做什么                                                                                                                                                            | 去向 / 原语                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run-wiring.ts:38,68-71,160-165,257-321,379-398`                                                          | 计算 `team`/`teamAdmin`，把 `TeamRuntimeConfig` 塞进 `extensions[TEAM_CONFIG_KEY]` / `TEAM_ADMIN_CONFIG_KEY`；`team_start` 的回写 `writeSessionSummon({kind:'team'})` | Team 已有 `run` 贡献 `team-runtime`（`plugin-team/src/run-contribution.ts`）。改为它在 `materialize/prepare` 里自己从 `PluginRunContext`（`plugin-node-api/src/run-contribution.ts:29`：`workspace / experts / expertPackages / selectedExpertPackageId / delegatedWritableRootsByMode`）+ G4 的 opaque summon 引用算出全部配置；Host 删分支 |
| `run-wiring-team.ts:1-317`（`summonOf` 的 team 段、`teamRuntimeOf`、`memberRuntimesOf`）                  | 读 TEAM.md / 档案 / 校验成员 / 组装成员 delegate                                                                                                                      | `teamRuntimeOf`/`memberRuntimesOf` → `plugin-team/src/node/runtime-facts.ts`（新）；`summonOf` 的通用半边（persona）留 Host，团队半边删                                                                                                                                                                                                      |
| `team-source.ts:1-120`                                                                                    | 工作区 TEAM.md 叠预制专家团包                                                                                                                                         | → `plugin-team/src/node/source.ts`（同名职责已在那里一半）                                                                                                                                                                                                                                                                                   |
| `session-team.ts:59,100-131`                                                                              | 会话召唤文档 `team.json`；旧 `{team}` 格式解析；`TOPOS_TEAM` 作初值                                                                                                   | 文件改名 `session-summon.ts`，只存 G4 的 opaque 引用；**旧 `{team}` 格式与 `TOPOS_TEAM` 直接删**（§23.3 旧会话拒收，env 初值属平台配置兼容）                                                                                                                                                                                                 |
| `summon.ts:57-72,159-213,218,287-310,372-460,543-560,610-660`                                             | 召唤目录里团队一支：`teamDisplayOf`/`teamFromExpertPackage`、`source:'package'\|'team-md'`、`summonableTeams`、`TEAM_NEEDS`/`assertSummonCapable`                     | 团队目录 → Team 的 G4 `summonProvider` 贡献；`assertSummonCapable` 改为通用「provider 不 active 即不可召唤」（G4）；文案归 Team                                                                                                                                                                                                              |
| `summon-rpc.ts:41-47`                                                                                     | `summon.*` 六条 RPC                                                                                                                                                   | 保留（通用），但返回体不再含 `teams` 分区：改 `items[]` + provider 自描述（G4）                                                                                                                                                                                                                                                              |
| `summon-external-runtime.ts:47-48`                                                                        | 用 Team 的 `AgentProfile`/`createNodeAgentProfileSource` 解析「召唤一个工作区 Agent，它由外部运行时跑」                                                               | **[C8]** + 本片：Agent 档案是 Team 的（`agent.*` controls 归 Team），解析搬进 Team 的 summon provider；外部运行时由 G7 槽取得                                                                                                                                                                                                                |
| `agent-delegate.ts:1-270`、`member-external-delegate.ts:1-140`                                            | 成员 delegate：本地 CLI 走 External 的 runner、A2A 走 Team 的 `probeA2aAgent`                                                                                         | A2A 半边 → Team；本地 CLI 半边 = Team↔External 跨 owner 适配 → **G7**（Team 提供 `@topos/plugin-team.member-runtimes` 槽，External 贡献；或复用 C8 EA-2 的 Work delegated-execution 槽）                                                                                                                                                     |
| `session-logs.ts:21,61-72,268-285`                                                                        | 用 `memberSessionIdOf` 截记号、判派生会话、聚合 token                                                                                                                 | **[C5]** G5 通用派生会话记号；Host 不 import 任何 owner                                                                                                                                                                                                                                                                                      |
| `external-conversation.ts:294-340`                                                                        | `task.origin === 'member'` 的帧日志写进 owner 会话                                                                                                                    | **[C8]**；本片要求 External 不再把成员执行帧直接写进父转录，而经 G7 交给 Team（见 §3.3 member-turns）                                                                                                                                                                                                                                        |
| `plugin-run-preparation.ts:12`、`plugin-platform.ts:8-17`、`plugin-agent-access.ts:4-18`、`types.ts:2,76` | 读/写/选择 `SummonRef`                                                                                                                                                | 跟随 G4 改形状，无 Team 分支                                                                                                                                                                                                                                                                                                                 |
| `control.ts:378-388`、`run-wiring-types.ts:11`                                                            | 注释提到早已删除的 `team.*` RPC / Team 外部成员                                                                                                                       | 删注释                                                                                                                                                                                                                                                                                                                                       |

### 3.2 CLI（6 个生产文件，`package.json:44` + `vitest.config.ts:72-73`）

| 文件:行                                                  | 去向                                                                                                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `commands/expert-team.ts:22-24,127-179`（`teamSuiteOf`） | → 删除；CLI 改走与 Host 同一条 run 贡献 + G4 opaque 引用                                                                                           |
| `commands/runtime-plugin-wiring.ts:15,118,161-163`       | 删 `TEAM_CONFIG_KEY` 注入                                                                                                                          |
| `commands/runtime-capabilities.ts:43,158-159,192`        | 删 `team` 能力分支                                                                                                                                 |
| `commands/config.ts:51`、`commands/dispatch.ts:88`       | `TOPOS_TEAM` → 通用 `TOPOS_SUMMON=<provider>:<id>`（**CLI 用法变化**，须在 dispatch 帮助里说清；或直接删，CLI 不再支持带队——需产品裁决，建议前者） |
| `commands/scaffold.ts:57-109`                            | `teams/demo/TEAM.md` 脚手架 → Team 的 `cliCommands`/脚手架贡献，或删（建议删：`init` 不该替某个插件铺数据）                                        |
| `report/redact.ts:355-367`                               | `'member.wakeup'` 专表 → 删；改名后落进既有「一个键管全部扩展事件」分支（`redact.ts:390`）。**B1 若先改 redact 结构需对齐**                        |

### 3.3 App（≈75 个生产文件；`package.json:58`、`vitest.alias.ts:69-71,80`）

按链分组（详细数据流见 gap 诊断 §3，本节只给落点）：

- **Team 活动面板链** → Team `conversation-inspector` surface（G2）+ topic（G3）：
  `model/activity/team-activity-data.ts`（`:38` import `memberOfRef`，`:546`）、`team-dag-geometry.ts`、
  `team-experts.ts:76`、`team-board-data.ts:13,23-87`、`ui/activity/Team{ActivityPanel,Dag,LeaderCard,MemberCard,Roster,TaskChip,TaskDetail,Board}.tsx`
  - `team-activity.module.css`/`team-board.module.css`、`application/activity/use-team-board.ts:16-208`（`:206-208` 解释
    `blackboard_write/read` 工具名与 `member` 终态）、`data/activity/board-{commands,parse}.ts`（`:19` 调
    `team.blackboard.read`）、`data/conversation-service.ts:5,29` + `model/conversation-service.ts:2,11-16`（`readTeamBoard`）、
    `app/composition/live-state.ts:33-39,140,230,299`（`live.board`）、`AppWorkspace.tsx:73,356-362,544`、
    `ConversationWorkspace.tsx:20,55`、`ConversationInspector.tsx:9,176,203`、`ConversationMonitor.tsx:10,26,36,99-100`、
    `conversation-monitor-model.ts:5,33`（`MonitorModuleId` 含 `'team'`）。
- **成员转录卡链** → Team `transcript-card` 实时实例（G1）：`model/transcript/transcript-member.ts`、
  `member-turns.ts:115`（与 External DTO 的跨 owner join）、`transcript-model.ts:212-216,717`、
  `transcript-types.ts:14`（`GuiRowKind:'member'`）、`transcript-groups.ts:34-38`、`ui/transcript/AppTranscript.tsx:26,46,163,187,456,717,763-769,937,1005,1034,1257-1267`
  （`ExternalExecutionLookup` 与 `TurnOwner:'member'`）、`ProcessCard.tsx:210,375`、`model/transcript/tool-input.ts:176-177`（黑板工具摘要 → 工具 presentation descriptor 回 Team manifest）。
- **工作项/后台条与 Team 的交叉** → **[C4]** G6：`transcript-work.ts:56-57,206`、`model/activity/active-dock.ts:52,170-230,399`、
  `ui/activity/ActiveDock.tsx:12,518-542`、`BackgroundProcessList.tsx`、`dock-shell.ts`。
- **召唤/启动台/输入区** → G4：`features/launchpad/application/use-team-picker.ts`、`ui/TeamCatalogSlot.tsx`、
  `ui/AgentCatalogSlot.tsx`、`ui/SummonCatalog.tsx:262,289`、`SummonDetail.tsx:54,79,96`、`SummonChip.tsx:100`、
  `model/slash-picker.ts:55,74,119-122,370`、`model/catalog-types.ts`、`data/{catalog-commands.ts:28-46,summon-commands.ts:23,assets-parse.ts:65-92,launchpad-service.ts}`、
  `conversation/data/sessions-parse.ts:12`、`ui/composer/{AppComposer.tsx:67,221-249,617,683,817-833,SlashPicker.tsx:20,46,ComposerPlus.tsx,ComposerDock.tsx,ComposerFooter.tsx}`、
  `features/workspaces/ui/FilePicker.tsx:21,42-46,178-197`（`TeamAgentChoice`、`MemberExecutionRuntime`）、`WorkspaceRoutes.tsx:186-187`。
  **`/teams` 斜杠与 `composer-slash` 来源改造与 [A]（A2）同改**。
- **其它**：`features/capabilities/ui/CapabilityPane.tsx`、`shared/ui/panes.module.css:147`（`data-connector-kind='team'`）、
  `app/bootstrap/first-paint.ts`、`app-flows.ts`、`host-commands.ts`、`queue/use-session-queue.ts`——逐个只剩注释或
  按 `kind` 取图标，随 G4 一并清；`features/diagnostics/model/session-replay-view.ts:62,394`（`member-wakeup`）随 G8。
- **gallery**：`gallery/{team-board-preview.{tsx,html},collaboration-preview.tsx:3-4,sections-panels.tsx:1-19,fixtures.ts,app-preview.tsx:388}`
  → 迁进 `topos-plugin-team` 自己的预览（或删）；App gallery 不得 import owner。

### 3.4 Desktop

`src-tauri/entitlements.plist:16`（Apple Team ID，无关）、`scripts/ensure-app-dev.mjs:12`、`test/dev-frontend.test.ts:32`
（注释提到已删除的 `team.list`）。只需改两处注释；门禁需把 Apple「Team ID」排除。

### 3.5 平台外但同链（不计入关闭判据，须同步）

`@topos/ui`：`shared/lib/process-names.ts`、`agent-identity.ts`（`topos.team.member`）、`surface.ts:80-159`（`TeamCatalogSlot`
等 DTO）、`launchpad/model/summon-catalog.ts`、`SummonPicker.tsx`——design §18 第 34 行已裁定回插件，归 D1 或本片
顺手；`topos-plugin-trajectory/src/model/{other-entry-projection.ts:32,trajectory-model.ts:185,223}` 依赖
`member.wakeup`/`member-wakeup` 字面量，改名后必须同提交更新；`topos-plugin-automation`（`SummonRef` 消费者 7 处）
跟随 G4 改形状。

## 4. 缺的通用原语与最小设计

**G1 转录卡片的实时实例（硬阻塞成员卡；与 C5/C8 共用）。** 现状：App 只闭合 `descriptor`
（`PresentationCard.tsx` + `extensionDisplayEvent`），`surface-instance` 与 `presentation.read` 零消费者
（`PluginSurfaceHost.tsx:228-300` 无 `presentation.*`）。§12.4 的 handle 绑定 `eventSeq`，但 member 帧是
**不落父日志的 agent 帧**，没有 eventSeq。最小设计：

- 扩展帧可带封存 `uiPresentation`（沿用 `UiPresentationV1`，`payloadRef.kind:'inline'`，限 64 KiB）与一个
  owner 自定的不透明 `presentationKey`；
- App 只做一件通用事：**同 `(pluginId, presentationKey)` 后到者替换先到者**，位置取首帧位置。乱序合并、
  行 id、状态解释全部回 Team（Team 每帧发**完整卡片快照**，不再发增量）；
- Host 为实时帧签发 handle，绑定 `{pluginId,surfaceId,sessionId,runId,presentationKey,payloadDigest,generation,connectionEpoch}`；
- 重放语义保持现状：member 卡今天重开会话后本就不出现（gap 诊断 §6），因此不补持久化，fallback 只用于
  插件停用/崩溃。
- 「连续成员成组成一块 TeamBoard」（`transcript-groups.ts:34`）改为 Team 只发一张**团队卡**（key=`team::<runId>`），
  成员是卡内行——这是唯一能让 App 不认识「成组」的做法；**位置语义有差异风险**（§10 R2）。

**G2 `conversation-inspector` 分区槽（硬阻塞活动面板「视觉不变」；与 C3/C4 共用）。** `MonitorModuleId =
'tasks'|'artifacts'|'team'` 三个模块全是插件领域，所以这是一个三消费者槽而非单消费者口子。最小设计：
slot 名 `conversation-inspector`，lifecycle `runtime`，静态声明 `order` 与 `visibleWhen: 'always'|'when-active'`；
iframe 高度由 surface 上报（复用既有 resize 通道）；App 只按 order 排列分区标题与 iframe。需改 design §12.2
slot 清单（平台变化，须在 design 写裁决）。**备选**：按 gap 诊断改走 `conversation-overlay`——零新槽，但入口/
容器/焦点全变，必须完整 UX 初稿，且 Work/Artifact 迟早仍要 G2。建议 G2。

**G3 iframe topic 订阅桥（硬阻塞活动面板实时性）。** Host/App 已有 plugin-topic 传输
（`platform/host/plugin-topic{,-client}.ts`），但 `PluginSurfaceHost` 不转 `control.subscribe`。最小设计：
surface 请求 `control.subscribe{topic}` → 校验 topic ∈ 本插件 manifest `topics` → 经 MessagePort 推
`{topic,seq,payload}`；断线重连时推一次 `resync` 让 surface 重读 snapshot。Team 侧新增 manifest `topics:
["team.activity"]` 与 `topicContribution`，按 `{workspace,session,team}` 发 snapshot/增量（黑板 cursor 合并
在 surface 内，取代 `use-team-board.ts` 扫工具名的触发器）。

**G4 开放召唤引用 + summon provider 贡献（硬阻塞；与 [A1]「召唤只读 catalog generation」同改）。** §18 第 19
行已裁定「summon 闭合枚举 → 不透明 extension key」。最小设计：

- `SummonRef = { provider: 'expert-package' | PluginId; id: string }`；平台只认识 `expert-package`
  （任何 `manifest.kind` 的专家包都按包召唤，persona 与 `selectedExpertPackageId` 照旧）；
- 插件以 `summonProviders` 贡献 `list(workspace) → SummonListing[]`（listing 自带 `icon`、`kindLabel`、
  `people[]`、`mentionables[]`、`editAction?`）与 `resolve(ref) → { persona?, requiresActive: true }`；
- Team 的 run 贡献看到 `selectedExpertPackageId` 指向 `kind:'team'` 包、或 provider=Team 的 TEAM.md 引用时，
  自己物化团队；`team_start` 回写召唤改走一个通用 `summon.select` 运行期端口（`plugin-agent-access.ts`
  已有 `selectSummon`）。
- provider 不 active → 平台通用错误「该 Agent 小队所需的插件未启用」（文案由 provider 静态声明），取代
  `assertSummonCapable`。

**G5 派生会话记号（[C5] 提供）。** 需要 core/通用层一个 `derivedSessionIdOf(parent, ownerKey, localId)` /
`parseDerivedSessionId()`，或 manifest 声明 `derivedSessionMarks`。Team 消费它替换 `--member-`
（`plugin-team/src/member.ts:72,96-104`）。**依赖接口**：解析结果至少给 `{parentId, ownerPluginId, localId}`。

**G6 Work 执行者呈现贡献（[C4] 提供）。** App 的 `ASSIGNEE_LABELS['topos.team.member']`、`active-dock.ts:204`
的 `'topos.team.member' → 'member'` 映射、`memberOfRef` 解码都要换成：Team 经 Work executor 槽（`@topos/plugin-work.executors`，
plugin-team manifest 已 consume）贡献 `assigneeDisplay(assigneeRef) → {label, identity, icon}`，Work 在
WorkItemView 里下发已解析的展示字段。**依赖接口**：Work slot 贡献增加 `display` 回调；WorkItemView 携带
`assigneeDisplay`。

**G7 成员运行时槽（[C8] 协作）。** Team 提供 `@topos/plugin-team.member-runtimes`（`cardinality:'many'`，
贡献 `{runtimeKind, probe(profile), run(task, signal) → MemberOutcome + executionPresentationRef}`）；External
Agent 贡献 `local-cli`。若 C8 的 EA-2 已建 Work delegated-execution 槽，则 Team 改消费那一个，不另立。
External 成员执行帧必须带 Team 可消费的 correlation（workItemId），由 Team 并入 G1 团队卡，取代
`member-turns.ts` 的摘块。

**G8 通用扩展 replay 条目（共享 C2/C4/C5）。** `ReplayEntryKind` 增一个 `extension` 档，内容由 owner 的
`replayEntry` 贡献给出 `{label, fields}`；诊断页与 trajectory 通用渲染。Team 只需把 `memberWakeupReplayEntry`
改成新形状。

## 5. 子提交（每个可独立通过 typecheck/test；顺序即依赖）

前置（建议共享刀，非 C6 独占）：**P-G1**、**P-G2**、**P-G3**（各自带夹具插件的 Red/Wire，不含任何 Team 字面量）。

**C6-1 Core：成员事件迁出（[本片]，依赖 B1 的命名空间约定）。**
文件：§2 表中 [本片] 各行；新增 `plugin-team/src/protocol/member-frames.ts`、改 `plugin-team/src/{member.ts,work-executor.ts,member-claim.ts,events.ts,plugin.ts}`
用 `extensionEventType(pluginKeyOf(TEAM_ID), 'member.started')`；`member.wakeup` 改 `ExtensionEvent` + 封存 `modelProjection`；
manifest `events[].id` 改新名；trajectory 两文件同步。
Red：Team 包新增「写出的帧类型均以 `plugin.<key>.` 开头」「wakeup 事件带封存 operation 且投影只搬运 text」；core 新增门禁
「`protocol/`、`session/types.ts`、`observability/` 不含 `member` 判别值」。Green：迁移。Wire：`topos-plugin-acceptance`
的 work-executors-wire 真跑一位成员，断言父会话日志里是新 extType、团长被唤醒。删除：core `test/protocol/member-events.test.ts`
移入 Team；`events.test.ts:48-52`、`increments.test.ts`、`replay.test.ts`、`model-visible.test.ts`、`run-settled.test.ts`
中 member 断言删除或迁 Team。

**C6-2 Core/CLI/Host：`paths.teams` 与 TEAM.md 来源回 Team。** `scope/home.ts:57,168`、`team-source.ts` → Team、
`cli/scaffold.ts`、acceptance `work-executors-wire.test.ts:235,334`。Red：Team 包「来源目录 = `<ws>/teams`」用例（钉物理位置不变）。

**C6-3 G4 召唤开放化（与 A1 同一 worktree 串行）。** core `summon.ts`；Host `summon.ts`、`summon-rpc.ts`、
`session-team.ts→session-summon.ts`、`plugin-platform.ts`、`plugin-agent-access.ts`、`plugin-run-preparation.ts`、`types.ts`；
Team 新增 `src/node/summon-provider.ts`（承接 `summonableTeams/teamMdListings/membersOf/packageTeamOf` 与 Agent 档案召唤）；
automation 跟随。Red：夹具 provider 插件无需改 Host/App 即出现在 `summon.list`；provider 停用时召唤被拒且错误不含内部标识；
旧 `{team}` 文档按「未召唤」处理（不解析）。Wire：Host 真实 catalog + Team provider → `summon.select` → 下一轮 run 贡献物化团队。

**C6-4 Host/CLI 运行装配归零。** `run-wiring.ts` 团队段、`run-wiring-team.ts`、`agent-delegate.ts`、`member-external-delegate.ts`、
`summon-external-runtime.ts` 的 Team 半边；CLI `expert-team.ts`、`runtime-plugin-wiring.ts`、`runtime-capabilities.ts`、`config.ts`、`dispatch.ts`。
依赖 G7（[C8]）与 G5（[C5]，`session-logs.ts`）。Red：Team 包 `runtime-facts.test.ts`（成员不存在即抛、运行方式标签、
可写根）从 Host `agent-delegate.test.ts`、`team-start-next-run.test.ts`、`prebuilt-team-charter.test.ts`、`summon-external-runtime.test.ts`、
`member-external-task.test.ts` 迁入；Host 新增「`run-wiring` 不认识任何 `extensions` 键名」源码门禁。Wire：Host 与 CLI 两个组合根
各跑一次带队运行（CLI 的 `plugin-runtime-wire.test.ts` 已有骨架）。

**C6-5 App 活动面板 → Team `conversation-inspector` surface（依赖 P-G2、P-G3、G6）。** 删 §3.3 第一组全部文件；
Team 新增 `src/surface-inspector/`（承接 `team-activity-data`、DAG 几何、黑板 merge/cursor、面板组件）与 `topicContribution`。
Red：Team 包迁入 `team-activity-data.test.ts`、`team-dag-geometry.test.ts`、`team-board-data.test.ts`、`board-cursor-shape`、
`team-board-markdown`、`team-activity-panel.test.tsx`；新增换 scope 不串板、断线 resync、`__proto__` topic。Wire：真实 Team →
Host topic → App broker → iframe；切 workspace/session、插件停用（分区消失、无报错）。

**C6-6 App 成员转录卡 → G1 团队卡（依赖 P-G1、G7、[C8] correlation）。** 删 §3.3 第二组；Team 新增
`src/surface-transcript/`（承接 `transcript-member` 的折叠逻辑、`TeamBoard/TeamMemberCard` 呈现、执行导轨）。
Red：迁入 `transcript-member.test.ts`、`team-board-card`、`member-card`、`team-member-merge`、`team-turn-identity`、
`member-failure-reason`、`member-card-collapse`、`turn-isolation` 中 member 段；新增同成员多拨工作、External 不可用、Team 停用 fallback。
Wire：真实成员运行的实时帧 → handle → iframe；成员执行流只出现一次。

**C6-7 App 召唤/输入区/工作项交叉清零（依赖 C6-3、G6、A2）。** §3.3 第三、四、五组 + gallery + `vitest.alias.ts:69-71,80` +
`package.json:58`；`/teams` 斜杠改 Team manifest `appActions: composer-slash`。

**C6-8 收口门禁 + 删包构建。** 见 §7。纯删除，零视觉变化。

## 6. 测试删改与新增汇总

- **整份迁入 Team 包**（保持行为断言，改 import 到 owner）：App 22 份（§5 C6-5/C6-6 所列 + `active-dock-blocked-member-anchor`、
  `work-blocked-ref`、`active-dock-identity-parity` 中 member 段）、Host 7 份（`session-team`、`summon-capability`、
  `summon-workspace-agent`、`expert-team-display`、`prebuilt-team-charter`、`agent-delegate`、`member-external-task`）、core 1 份。
- **改写为通用夹具**（不再以 Team 为样本）：App `summon-single-truth`、`summon-refresh-guard`、`summon-catalog*`、
  `composer-team-removed`、`conversation-monitor.test.tsx`、`active-dock-wire`、`team-activity-wire`；Host `summon-rpc`、
  `child-session-hidden`、`session-list-title`、`capabilities`、`plugin-data-scopes`、`plugin-diagnostics-access`。
- **删除**（守的是将被删除的平台实现）：App `board-commands.test.ts`、`team-picker-workspace.test.tsx`、`team-board-height`；
  三包 `dependency-audit.test.ts` 的 `@topos/plugin-team` 允许项（App `:85,221,227`、Host `:107`、CLI `:111`）。
- **新增门禁**（需变异检验）：§7 的五包静态扫描；G1 「同 key 替换」与伪造 handle 拒绝；G3 未声明 topic 拒绝；G4 provider 停用拒召唤。
  变异：把 G3 的 topic 校验改成恒真 → 越权订阅用例必须红；把 G4 的 provider active 判定删掉 → 停用用例必须红。

## 7. 关闭判据验证命令（§23.4 四件）

```bash
cd /Users/custw/Documents/code/topos-worktrees/<c6-worktree>
# 1. 平台五包静态引用为零（源码+测试+配置；排除 Apple Team ID）
rg -n -i "plugin-team|@test-plugin/team|\bteams?\b|Team[A-Z]\w*|member\.(started|status|report|progress|wakeup)|member-wakeup|blackboard|memberOfRef|memberRef|topos\.team|--member-|TOPOS_TEAM|'member'|kind === 'team'" \
  packages/topos-{core,host,app,cli,desktop} --glob '!node_modules' --glob '!dist' --glob '!target' \
  | rg -v "entitlements\.plist|expert/(package|roster)\.ts|composition/expert-packages\.ts|node/expert-package\.ts"
#    期望：无输出（白名单仅在 §2 专家包格式裁决为「保留」时成立）
# 2. 删 Team 包后全仓构建
git stash -u && mv packages/topos-plugin-team /private/tmp/claude-501/team-off && pnpm -r typecheck && pnpm -r build; mv /private/tmp/claude-501/team-off packages/topos-plugin-team
# 3. 空 catalog
pnpm --filter @topos/host test -- empty-catalog && pnpm --filter @topos/app test -- empty-catalog && pnpm --filter @topos/cli test -- empty-catalog
# 4. 所有者包内行为用例 + 验收
pnpm --filter @topos/plugin-team test && pnpm --filter @topos/plugin-acceptance test -- work-executors-wire team
```

第 1 条的词表应同时落成 `packages/topos-{core,host,app,cli}/test/package/team-ownership.test.ts`（每包一份，按 CLAUDE.md
「不跨包扫描」惯例），不是只在 PR 里手跑。

## 8. UX 初稿判定

| 改动                                        | 视觉                                                 | 是否需事前初稿                                                                                                                                                                             |
| ------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 活动面板迁 `conversation-inspector`（G2）   | 位置、标题、DAG、名册、黑板不变                      | 主体标「**前后截图等价**」（亮/暗 × 1440/390 各一对，PR 内嵌）；**但 iframe 加载中/崩溃/插件停用这三态是新增可见态，须出 UX 初稿**（可复用 S-APP-02 容器语言，写进本 change design §12.5） |
| 活动面板改走 `conversation-overlay`（备选） | 入口/容器/焦点全变                                   | 完整初稿（gap 诊断 TS-2 已列清单）                                                                                                                                                         |
| 成员团队卡（G1）                            | 目标严格等价                                         | 「前后截图等价」；若 G1 的「团队卡一张」导致成组位置变化（R2），必须先补初稿再实现                                                                                                         |
| 召唤目录/芯片/详情（G4）                    | 图标与「Agent 小队」文案改由 provider 声明，屏幕不变 | 「前后截图等价」                                                                                                                                                                           |
| CLI `TOPOS_SUMMON`                          | 命令行用法变化                                       | 非界面；在 dispatch 帮助与 change design 写裁决                                                                                                                                            |

## 9. 与其它切片的冲突与依赖

- **A1**：同改 `summon.ts`、`summon-rpc.ts`、`run-wiring.ts`、`plugin-run-preparation.ts`（「召唤只读 catalog generation」）。C6-3 必须在 A1 合并后基于其分支开工，或 A1 直接吸收 G4。
- **A2**：同改 `SlashPicker.tsx`、`slash-picker.ts`、`AppComposer.tsx` 斜杠来源。C6-7 在 A2 后。
- **A3**：删 `kernel-plugin-contrib.ts`；本片不用 `sanitizePluginId`，无冲突。
- **B1**：定义 `plugin.<pluginKey>.*` 命名与 v2 版本史；C6-1 依赖其命名约定（建议 B1 先合入一个
  `pluginEventType(pluginId, name)` 纯函数）；`redact.ts` 与 `model-visible.ts` 注释两边都改，按 B1 先、C6 后。
- **C4 Work**（依赖接口）：G6 assignee 展示贡献；`protocol/work.ts` 中 `member` 注释；`transcript-work.ts`/`active-dock.ts` 由 C4 清 Work 半边、C6 清 Team 半边——**同文件，须串行**（建议 C4 先）；G2 若由 C4 先实现，C6 直接消费。
- **C5 Subagent**（依赖接口）：G5 派生会话记号（`session-logs.ts` 两侧同改，C5 先）；G1 若由 C5 先实现（子代理卡同样是不落父日志的帧），C6 消费；`AppTranscript.tsx`、`transcript-model.ts`、`transcript-types.ts`、`ProcessCard.tsx` 同文件串行。另：`team → subagent` 包依赖（「成员不许派子代理」）不受本片影响。
- **C3 Artifact**：G2 第三个消费者；`ConversationMonitor.tsx` 同文件。
- **C8 External Agent**：G7、`external-conversation.ts:294-340`、`member-turns.ts`/`ExternalExecutionLookup`、`summon-external-runtime.ts`。**C6-6 必须在 C8 的成员执行 correlation 落地后**，否则只能继续读 External DTO，构成伪迁移。
- **D1**：`CAPABILITY_BLOCKS` 的 `team` 条目、`host-capabilities.ts` `requires`、`@topos/ui` 共享 DTO、Vitest alias 收尾归 D1；本片只删 App/Host/CLI 自己的 alias 与依赖。

## 10. 风险

- **R1 召唤开放化是本片最大的隐性面**：G4 改的是 Host/App/CLI/automation/ui 五处共享形状，回归面远大于 Team 本身；且与 A1 同文件。
- **R2 团队卡成组语义**：今天 App 把「连续的成员行」成组，成员行与助手行交错时会出现多个组；owner 发「每次运行一张团队卡」后，交错场景的位置会变。需在 C6-6 Red 里先钉住现状截图，确认是否等价，不等价即走 UX 初稿。
- **R3 member 卡实时帧没有持久事实**：G1 若被误设计成要求 eventSeq，会逼出「把成员帧写进父日志」——那会违反 `member.ts` 头注释里的并发/墙的裁决，并改变重开会话的可见行为。
- **R4 `paths.teams` 去留口径**：C2/C4 若把各自目录迁进 plugin data scope 而本片保留物理位置，会出现两种口径；需三片统一。
- **R5 专家包 `kind:'team'` 裁决**：若裁成「也要迁出」，core 专家包格式需扩展原语，本片 +1.5 亿且与 Skill 已迁的 `expertPackageProjections` 交叉。
- **R6 测试迁移量**：App 侧 ≈35 份 Team 相关用例中大量直接 render App 组件；迁进 Team 后须改为 surface 内渲染，夹具（`fake-host.ts`、`agent-builder-modal.fixture.tsx`）要重造。

## 11. token 预估修正（原估 5–9 亿）

| 块                                                       | 估计（亿）                                 |
| -------------------------------------------------------- | ------------------------------------------ |
| C6-1 成员事件迁出 + trajectory 同步                      | 0.6–1.0                                    |
| C6-2 `paths.teams` / 来源                                | 0.2–0.4                                    |
| C6-3 G4 召唤开放化（含 automation/ui 跟随）              | 1.2–2.0                                    |
| C6-4 Host/CLI 装配归零（含测试迁移；G5/G7 接口已存在时） | 0.8–1.3                                    |
| C6-5 活动面板 surface（G2/G3 已存在时）                  | 0.8–1.2                                    |
| C6-6 团队卡（G1 已存在时）                               | 0.8–1.4                                    |
| C6-7/8 清零 + 门禁 + 删包构建                            | 0.3–0.5                                    |
| **小计（共享原语由别片提供）**                           | **4.7–7.8（前提：C4/C5/C8 接口按时就绪）** |
| 若 C6 自建 G1（1.2–2.0）、G2（0.5–0.8）、G3（0.4–0.7）   | **+2.1–3.5 → 约 7–11**                     |

§23.3 省掉了 compat 物化与旧历史 receipt（gap 诊断 TS-1 的一半与 TS-4 的 frozen 部分，约 −1.5 亿），但 G4
召唤开放化是原估未计入的新增项（+1.2–2.0 亿），两者大体对冲。原估下限 5 亿只在 G1–G3 全由别片承担时成立。
