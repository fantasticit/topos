# 硬切 B1：协议主版本 v2 与 v1 历史兼容删除诊断

基线：worktree `feat-plugin-hardcut-decisions`，HEAD `13681913`（叠在 PR #234 上）。裁决依据 design §23.3
（与 §15/§15.1/§15.2 冲突处以 §23 为准）、tasks §10.4。本文只诊断，不含实现。

## 0. 结论速览

1. **会话日志从来没有版本字段，所谓「既有主版本拒收路径」只存在于帧 codec。** `PROTOCOL_MAJOR_VERSION`
   在 `packages/topos-core/src/protocol/version.ts:20`；唯一的拒收点是 `protocol/codec.ts:196`
   `checkVersion(value.v, value.vMinor)`，只管线上帧（Host↔App、`--json` 输出）。`session/types.ts` 与
   `session/log.ts` 没有任何 version 字段，`session.started` 类型存在（`types.ts:281`），但生产代码**从不写**
   （全仓 src 无写入点）。所以光把 20 行改成 `2`，v1 会话照样能打开、照样能追加——§23.3 的目标落不了地。
   B1 必须**新建会话级版本头**，再复用 `checkVersion` 做判定。
2. 「v1 插件事件」里大部分**仍是当前写入的协议本体**，B1 不能删：`work.injected`、`compaction.*`、
   `subagent.report`、`member.wakeup`、`context.pressure`、`artifact.*`、`work.delta/focus`、`subagent.*`、
   `member.*` 都有当前生产者（见 §2）。真正只服务历史的只有 `memory.injected`（零生产者）。
3. compat capsule / ownership proof / 声明式 compat 解释器 / 模型与 UI 投影回执 / `legacyOwnedEventTypes`
   **全部只服务历史**：官方插件 manifest 没有一个声明 `toposPlugin.compat` 或 `ownedLegacy*`，
   `topos.projection.{model,ui}-materialized` 唯一生产者是 `plugin-runtime/src/compat-materialization.ts`。
   可整链删除。当前会话真正依赖的是 **工具展示回执 `topos.presentation.*` + `appendStaged/completeStaged`
   发布门 + fork 重基准化 + 扩展事件内联 `modelProjection`**，这些保留。
4. **对 §23.3 的一处纠偏**：「CLI `--agent` replay 兼容」与「External Agent 历史 replay」并不只服务
   v1 历史。`projectConversationTextReplay` / `projectConversationReplay` 解释的是**当前仍在写入**的
   `topos.external-agent.{message,result,frame}`（`plugin-external-agent/src/delivery.ts:73` 等），Host 重启
   后重开会话（`topos-host/src/history-replay.ts:113`）和 `topos replay` 都靠它。B1 删掉会让当前 External
   会话重开后正文消失。**判定：迁给 C8**，由 owner 在写入时内联 `uiPresentation` 后再删读取期 projector。
5. 工具 legacy v1 展示 fallback 中，**插件工具条目可删**（实时路径已由 `composition/agent.ts:356`
   `presentedEventSink` 在首个 `tool.pending` 后补发回执；回放读持久回执），**平台工具条目必须保留**
   （`Read/Write/Edit/Bash/PowerShell/BackgroundOutput/BackgroundKill/Glob/Grep/ask_user` 不带
   `uiPresentation`，没有回执）。
6. 预估修正：B1 从 4–8 亿下调为 **2.5–4.5 亿**（External replay 两处转 C8；compat 链是纯删除）。另需
   一张 UX 初稿（v1 会话不可打开的提示），否则按 `control/rules/ux-design-workflow.md` 不能动 App。

## 1. 版本号、拒收层与用户提示

### 1.1 现状

| 位置                                            | 事实                                                                                                                                                                                |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/protocol/version.ts:20`               | `PROTOCOL_MAJOR_VERSION = 1`；`:408` `PROTOCOL_VERSION`、`:411` `SUPPORTED_PROTOCOL_VERSIONS`、`:413` `VERSION_MISMATCH_CODE='PROTOCOL_VERSION_UNSUPPORTED'`、`:483` `checkVersion` |
| `core/src/protocol/codec.ts:196`                | 帧解码先验主版本，不受支持返回 mismatch，不解析载荷                                                                                                                                 |
| `core/src/protocol/seq.ts:58`、`version.ts:507` | 帧头 `v` 缺省取主版本常量，改常量即全部新帧变 v2                                                                                                                                    |
| `app/src/app/composition/live-state.ts:698-716` | 帧级拒收在界面上只有 `console.warn`；Host 与 App 同版本发行，改常量后两端一致，不构成问题                                                                                           |
| `cli/src/report/collect.ts:57`                  | 诊断报告写出主版本，自动跟随                                                                                                                                                        |
| `core/src/session/log.ts:175-443`               | `DefaultSessionLog` 读写都不看版本；`read()` 直接透传 store 迭代器（`:432`）                                                                                                        |

### 1.2 推荐方案：会话首条记账事件 `session.protocol`

- 新增 `BookkeepingEvent`：`{ type: 'session.protocol'; v: number; vMinor?: number }`（字段名与帧头一致，
  直接喂给 `checkVersion`）。只进日志，不进模型、不进 transcript。
- **写入**：`DefaultSessionLog` 在 `appendAtomically`（`log.ts:279`）与 `appendStaged`（`:306`）观察到
  `tail === 0` 时，在同一次 `appendIfTail(stream, 0, [header, ...batch])` 里前插头，**返回给调用方的
  range 必须剔除头**（`from + 1`），否则 `appendStaged` 用 `range.from` 当目标 seq 生成的工具展示回执
  会指向头而不是 assistant 消息。`publish` 也只发布 batch，不发布头。
- **读取**：新增私有 `assertProtocol(first)`，在 `collect()`（`:247`，records/append/staged 都经过它）与
  `read()`（包一层迭代器）检查第一条：空流放行；首条不是 `session.protocol` 视为主版本 1；`checkVersion`
  不通过即抛 `SessionError('SESSION_PROTOCOL_UNSUPPORTED', …)`。`lastSeq()` 不读内容，保持不变——空会话判定
  不受影响，追加时仍会在 `collect` 处被拦。
- **fork**：`forkSession`（`log.ts:473`）先由 child 首次追加自动得到头（seq 1），`session.forked` 变 seq 2，
  `FIRST_FORK_SEED_SEQ`（`:464`）由 2 改 3；种子过滤掉父日志的头（父 seq 1 不复制，映射从父 seq 2 起）。
  `fork-rebase.ts:73 seqMappingOf` 需要按「跳过头」建映射。
- 选这个方案而不是改存储目录或分片名（`store/local/segment-file.ts:12` `events-`）的理由：版本属于会话
  事实，应当在日志里自描述；改目录会把 spill/spans/附件与日志拆开，改分片名会把会话语义漏进通用
  EventStore（安全审计、external task journal 也用它）。代价是新会话 seq 整体 +1，测试侧影响见 §5。
- 备选（若实现代理实测 seq 漂移改动超出预算）：头不占 seq，改为首条事件顶层保留键 `protocol: 2`，
  读取时校验并剥除。它省掉 seq 漂移，但「写进去的字节 ≠ 读出来的值」，摘要必须一律在剥除后计算，
  隐蔽性更高。**不推荐作为首选。**

### 1.3 拒收落在哪一层、提示从哪出

- 判定只在 **Core `SessionLog`** 一处（单一判据）。所有消费方都经 `openSessionLog`：Host 运行/重放/列表/
  统计/子日志（`session-logs.ts:149,232,249,302`、`session-empty.ts:18`、`summon-log.ts`、
  `presentation-recovery.ts`）、CLI `replay`/`run`/`report`。
- 错误文案在 Core 的 `SessionError.message`，按 `control/rules/user-facing-copy.md` 三段式，建议：
  「这个会话由旧版本创建，当前版本无法打开。旧会话的记录仍保留在磁盘上，但不再支持查看或继续；
  请新建会话继续工作。」不出现 `v1`、`protocol` 等内部标识。
- **CLI**：`replay.ts:161-163` 与 `run` 已把 `error.message` 打到 stderr 并返回 `EXIT_CODES.USAGE`，无需新
  路径，只需用例。
- **Host → App**：`history-replay.ts:104-108` 现在「读不出来就安静收场」——v1 会话会表现成一片空白，
  违反「明确提示」。改为：捕获 `SESSION_PROTOCOL_UNSUPPORTED` 时发一条 `notice`，code 新增
  `REPLAY_NOTICE_CODES.protocolUnsupported`（`core/src/protocol/events.ts:516`）；App 仿照
  `features/conversation/model/session-materialization.ts` 折叠成会话级状态，在
  `AppWorkspace.tsx:588` 同一位置出提示并禁用输入。用户向 v1 会话发送时，Host 追加会抛同一错误，走
  既有运行错误路径（需用例确认它不是静默失败）。
- 会话列表：`firstUserTextOf` 读失败已被吞成无标题；是否在列表上标注「无法打开」属 UX 决定，放进同一
  张初稿，B1 不预设。

## 2. 「v1」类型逐个分类

判据：当前源码（非 test/gallery）是否仍有生产者。有生产者 = 当前协议本体，B1 不删。

| 类型（位置）                                                                                                             | 当前生产者                                                            | 分类                                                        |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| `memory.injected`（`session/types.ts:185-192,522`）                                                                      | 无（`types.ts:176` 自述已停产）                                       | **B1 删**                                                   |
| `work.injected`（`types.ts:194`）                                                                                        | `plugin-work/src/view.ts:493`                                         | 保留 → C4                                                   |
| `compaction.summary/started/finished`（`types.ts:206,440,471`）                                                          | `plugin-context/src/compact.ts:211,313,254`                           | 保留 → C1                                                   |
| `subagent.report` 会话事件（`types.ts:228`）                                                                             | `plugin-subagent/src/report.ts:132`                                   | 保留 → C5                                                   |
| `member.wakeup`（`types.ts:261`）                                                                                        | `plugin-team/src/member-claim.ts:50`                                  | 保留 → C6                                                   |
| `context.pressure` 帧（`protocol/events.ts:388`）                                                                        | `plugin-context/src/pressure.ts:231`                                  | 保留 → C1                                                   |
| `artifact.published/superseded`（`events.ts:340,355`）                                                                   | `plugin-artifact/src/artifact/view.ts:104,112`                        | 保留 → C3                                                   |
| `work.delta/focus` + `work-sync.ts`（`protocol/work.ts:218,241`）                                                        | `plugin-work/src/publish.ts`、`runtime.ts`；App `applyWorkDelta` 4 处 | 保留 → C4                                                   |
| `subagent.started/status/report` 帧（`protocol/subagent.ts`）                                                            | `plugin-subagent/src/suite.ts`                                        | 保留 → C5                                                   |
| `member.started/status/progress/report`（`protocol/member.ts`）                                                          | `plugin-team/src/member.ts`、`work-executor.ts`                       | 保留 → C6                                                   |
| `topos.external-agent.{message,result,frame}` 扩展事件                                                                   | `plugin-external-agent/src/delivery.ts:73` 等                         | 保留 → C8                                                   |
| `session/replay.ts:106-141` 对 `subagent.report` 的投影                                                                  | 服务当前会话重开                                                      | 保留 → C5                                                   |
| `UserMessageEvent.collaborationMessageId`（`types.ts:80-98`）、`protocol/subagent.ts:56-60` 自述「收回要抬主版本」的字段 | 无生产者                                                              | 可删但**不在 B1 顺手做**（与插件迁移无关，另开一片或随 C5） |

`memory.injected` 的完整删除面：`session/types.ts:160-192,522`；`session/index.ts:26`；`core/src/index.ts:241`；
`session/model-visible.ts:282` 注释；`observability/replay.ts:291-297` 与 `observability/types.ts:440`
（`memory` replay kind，唯一生产者就是它和 `plugin-memory/src/events.ts:96-98`）；`plugin-memory/src/events.ts:9,96`、
`plugin.ts:12,46`、`index.ts:152`；`cli/src/report/redact.ts:308`；`app/src/features/diagnostics/model/session-replay-view.ts:41,153,213`；
`protocol/version.ts:300-310` 那段披露改写进 v2 说明。

## 3. compat / ownership / receipt 模块分类

| 模块                                                                                                                                                                                                             | 当前会话路径是否使用                                                                                                                                                                                                | 分类                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin-runtime/src/compat-capsule.ts`（351 行）                                                                                                                                                                 | 否；仅 `bundled-loader.ts:8,93-125`、`installed-discovery.ts` 在 manifest 有 `compat` 时捕获，官方 manifest 零声明                                                                                                  | **B1 删**                                                                                                                                                                                         |
| `compat-projection.ts`（364）、`compat-materialization.ts`（236）                                                                                                                                                | 否；只有 index 导出与测试                                                                                                                                                                                           | **B1 删**                                                                                                                                                                                         |
| `compat-authority.ts`（2）及 `host-runtime.ts:26,378,396,407-408,469`、`host-runtime-contract.ts:11,81` 的 `VERIFIED_LEGACY_COMPAT_AUTHORITY` 分支                                                               | 只决定是否暴露 `loadCompat`                                                                                                                                                                                         | **B1 删**                                                                                                                                                                                         |
| `legacy-ownership-{proof,registry,authority,catalog,portable}.ts`、`legacy-compat-reconciliation.ts`                                                                                                             | **Host 生产路径确实接线**：`topos-host/src/main.ts:446-464` 建 `legacy-ownership` EventStore，`filesystem-host.ts:111-131,84-108` 启动时 bootstrap 并可能产出 `incompatible` 阻断；但因无 compat 声明，阻断永不触发 | **B1 删**（连同 main.ts 接线）                                                                                                                                                                    |
| `plugin-contract/src/{compat-declaration,compat-projection,legacy-ownership-proof}.ts`；`manifest.ts:17,26,472,482`、`types.ts:63-70,241` 的 `compat`/`ownedLegacy*`                                             | 否                                                                                                                                                                                                                  | **B1 删**；manifest 出现 `compat` 键改为未知键拒绝                                                                                                                                                |
| `plugin-contract/src/legacy-cli-compatibility.ts`、`plugin-runtime/src/legacy-cli-compatibilities.ts`、`static-compatibilities.ts`                                                                               | 是：`run --agent` 当前可用                                                                                                                                                                                          | 保留 → C8                                                                                                                                                                                         |
| `migration-{coordinator,journal,blocks}.ts`、`expert-package-migrations.ts`                                                                                                                                      | 是：插件数据迁移，与协议无关                                                                                                                                                                                        | 保留                                                                                                                                                                                              |
| Core `protocol/projection-materialization.ts`：`ProjectionOperationV1/ModelProjectionV1/UiPresentationV1` 与 `modelProjectionOf/uiPresentationOf`（`:6-60,186-375`）                                             | 是：`ExtensionEvent` 内联判定（`types.ts:509-510`）与 derive 读取                                                                                                                                                   | **保留**（C 阶段新事件的落点）                                                                                                                                                                    |
| 同文件 `MODEL_/UI_PRESENTATION_RECEIPT_TYPE`、`ReceiptIdentityV1`、`ProjectionReceiptV1`、`projectionReceiptOf`（`:3-4,62-82,379-430`）                                                                          | 否；`compatDigest` 字段本身就绑定 capsule                                                                                                                                                                           | **B1 删**                                                                                                                                                                                         |
| `session/projection-materialization.ts` 的 `receiptEventOf/recordReceipt/applyReceipt/indexReceipts/assertClaimedComplete`（`:16-28,74-163,165-182`）与 `claimedEventTypes` 参数                                 | 否                                                                                                                                                                                                                  | **B1 删**，保留 `indexInline` 与 `canonicalSessionEventDigest`（`:36`，工具展示回执在用）                                                                                                         |
| `derive.ts:44,202-206,213-216,264-277` 的 `legacyOwnedEventTypes`、`receiptSeqs` 跳过；`replay.ts:231,377`                                                                                                       | 否                                                                                                                                                                                                                  | **B1 删**，`projectionFor`（`derive.ts:164`）只剩「内联判定 → 在线 projector」两档                                                                                                                |
| `fork-rebase.ts:10-12,163-188,219-260` 的投影回执重绑                                                                                                                                                            | 否                                                                                                                                                                                                                  | **B1 删**；`:102-161` 内联 `modelProjection` 重基准与 `:41-72,200-210` 工具展示批次保留                                                                                                           |
| 工具展示回执：`protocol/tool-presentation.ts`、`session/presentation-materialization.ts`、`loop/presentation-materialization.ts`、`log.ts:306-430` staged/publication lease、`host/src/presentation-recovery.ts` | **是**，每次新工具调用都写                                                                                                                                                                                          | **保留**                                                                                                                                                                                          |
| `observability/replay.ts:283-322,340` `legacyNativeEntryOf` canonical fallback                                                                                                                                   | 对当前会话：owner 在场时与 owner descriptor 等价（ledger 已对账）；owner 缺席时它让 `work.injected` 等仍显示结构化条目                                                                                              | **B1 删**：它先于 owner 的理由是「无 signed proof 时防 installed 插件抢占」，§23.2 关掉 installed 后该威胁不存在；owner 缺席降级为通用条目是 §15 允许的行为。`memory.injected` 分支随 §2 一并消失 |
| `replay.ts` `projectExtension` 选项、Host `history-replay.ts:25,112-114`、`presentation-recovery.ts:18`、CLI `replay.ts:13,153-155`                                                                              | **是**（当前 External 会话）                                                                                                                                                                                        | 保留 → C8（见 §0.4）                                                                                                                                                                              |

## 4. 分子提交清单

每片一个提交，按序；每片完成即跑 §6 对应命令。

**B1.0 文档与 UX 初稿**（不动代码）

- design §23.3 追加「会话头」裁决与 §0.4 纠偏；tasks §10.4 拆出子项，§10.12 C8 接收 External replay 两处；
  UX 初稿（v1 会话不可打开提示、输入禁用、列表是否标注）写进本 change 的 design/spec 并附图。

**B1.1 Core：v2 与会话头拒收**

- 改 `protocol/version.ts:20` → `2`；`PROTOCOL_MINOR_VERSION`（`:405`）重置为 `0`，变更史改写为「v2 起」并
  保留 v1 史作归档注释（或整体删去，v1 史在 git 里）。
- 改 `session/types.ts`：新增 `SessionProtocolEvent` 进 `BookkeepingEvent`（`:512-523`）。
- 改 `session/log.ts`：`SessionErrorCode`（`:36-48`）加 `SESSION_PROTOCOL_UNSUPPORTED`；`collect`/`read`/
  `appendAtomically`/`appendStaged`/`completeStaged` 按 §1.2 落头与校验；`FIRST_FORK_SEED_SEQ` 改 3；
  `fork-rebase.ts:73` 映射跳过头。
- 改 `session/replay.ts:56-60` 与 `observability/replay.ts:392` 附近：`session.protocol` 不呈现；
  `observability/replay-entry-validation.ts`、`observability/types.ts` 若有穷尽表一并补。
- 改 `cli/src/report/redact.ts:243` 的 `SESSION_EVENT_RULES`（`Record<SessionEventType,…>` 会编译失败逼你补）；
  `plugin-trajectory/src/model/other-entry-projection.ts:25` 同理。
- 改 `protocol/events.ts:516` 增 `REPLAY_NOTICE_CODES.protocolUnsupported`。

**B1.2 Host/App/CLI 提示 Wire**（依赖 B1.0 初稿）

- 改 `host/src/history-replay.ts:104-108`：区分 `SESSION_PROTOCOL_UNSUPPORTED` 与其它读失败，前者发 notice 帧。
- 改 `host/src/presentation-recovery.ts`：对不支持的会话不得进入恢复循环（否则每次 attach 都报恢复失败）。
- 新增/改 App 会话状态折叠（仿 `session-materialization.ts`）与 `AppWorkspace.tsx:588` 提示位、输入禁用。
- CLI 无代码改动，只加用例。

**B1.3 删除历史 compat / ownership 链**（plugin-contract、plugin-runtime、host main、desktop 脚本）

- 删 runtime：`compat-capsule.ts`、`compat-projection.ts`、`compat-materialization.ts`、`compat-authority.ts`、
  `legacy-ownership-{proof,registry,authority,catalog,portable}.ts`、`legacy-compat-reconciliation.ts`；
  `index.ts:128-154,143,245-262` 对应导出。
- 改 runtime：`filesystem-host.ts:5-18,34-42,55-108,111-131,183` 去掉 ownership 参数与阻断；
  `bundled-loader.ts:8,93-125,226` 去掉 capsule 捕获与 `loadCompat`；`host-runtime.ts` 与
  `host-runtime-contract.ts` 去掉 authority 分支与 `compatArtifact`；`candidate-pipeline.ts`
  `PluginCompatArtifactIdentity`；`installed-discovery.ts` 的 capsule 捕获（与 A1 冲突，见 §7）。
- 删 contract：`compat-declaration.ts`、`compat-projection.ts`、`legacy-ownership-proof.ts`；改 `manifest.ts`、
  `types.ts:63-70,241`、`index.ts` 导出。
- 改 host：`main.ts:14,446-464` 删 `legacyOwnership` 与 `ownershipContext`。磁盘上已有的
  `<home>/users/<u>/security/legacy-ownership` 不读不删（不碰用户数据），在 tasks 已知口子记一笔。
- 删 desktop：`scripts/stage-legacy-ownership-release.mjs`；改 `build-sidecar.mjs:43,278-282`、
  `portable-package.mjs:20-21,258-263`。

**B1.4 Core 删除历史回执、canonical fallback 与 `memory.injected`**

- 按 §3 表删 `protocol/projection-materialization.ts` 回执部分、`session/projection-materialization.ts`
  回执索引、`derive.ts`/`replay.ts` 的 `legacyOwnedEventTypes`、`fork-rebase.ts` 回执重绑、
  `observability/replay.ts:283-322` 与 `:340` 的 `legacyNativeEntryOf ??`。
- 按 §2 删 `memory.injected` 全面（含 plugin-memory 的 legacy replay entry 与 App/CLI/trajectory 展示）。

**B1.5 UI/App 删除插件工具 legacy 展示 fallback（含 Workflow）**

- 改 `topos-ui/src/shared/lib/process-names.ts:8-56`：只留平台工具（`Read/Write/Edit/Bash/PowerShell/
BackgroundOutput/BackgroundKill/Glob/Grep/ask_user`）。
- 改 `topos-ui/src/shared/lib/agent-identity.ts:181-245`：同上，删 `conversation_read`、`agent_*`、
  `external_agent_*`、`work_*`、`blackboard_*`、`team_*`、`expert_create`、`memory_*`、`artifact_*`、
  `blob_read`、`desktop_pet_install`、`subagent_*`、`workflow_*`（Workflow 的 legacy title/tone/icon 即此三行）。
- 改 `app/src/features/conversation/ui/activity/ActiveDock.tsx:66-75`：它借 `toolIdentityOf('work_create')`
  取任务列表图标，删表后会退成扳手——改为本地常量 `{ tone: 'green', icon: 'list-checks' }`。
- **不动** `app/.../transcript/tool-input.ts:132-195 SUMMARIES`：那是当前调用的入参摘要，不是 v1 fallback
  （ledger Workflow 行已把它归给后续通用 summary materializer）。`RequestCard.tsx:254` 是外部工具违规的
  名字，保持 `toolLabelOf` 原样回落。

**B1.6 规则与台账**

- CLAUDE.md 第 72 行按 §10 改写；ledger 九行「剩余债务」删去「冻结 v1 codec 待 2.3a/3.11b 后删除」
  「legacy v1 fallback 待统一删除」等措辞，改为「v2 当前事件仍由 core 承载，待 C 阶段迁出」；
  tasks 中 2.3a、3.11a–e、R2–R6 标为「§23.3 撤销」。

## 5. 测试删改与新增

**删除**（只服务历史）：

- runtime：`test/compat-materialization.test.ts`、`compat-projection.test.ts`、`legacy-ownership-authority.test.ts`、
  `legacy-ownership-proof.test.ts`、`legacy-ownership-startup-order.test.ts`；`bundled-loader.test.ts`、
  `installed-discovery.test.ts`、`installed-approval-admission.test.ts` 中 compat/ownership 段。
- contract：`test/compat-projection.test.ts`、`legacy-ownership-proof.test.ts`，`manifest.test.ts`/`compatibility.test.ts`
  的 compat 段改为「`compat` 键被拒」。
- core：`test/protocol/projection-materialization.test.ts` 与 `test/session/projection-materialization{,-wire}.test.ts`
  的回执段（内联判定段保留）；`test/integration/session-replay.test.ts`（真实 v1 jsonl 夹具，整份删或改写为
  「该夹具被拒」）；`observability/replay.test.ts:60,319,815,987`、`loop/scope.test.ts:58,347`、
  `package/out-of-scope.test.ts:51-54` 的 `memory.injected` 段。
- desktop：`test/legacy-ownership-release-staging.test.ts`。
- ui：`test/shared/lib/{work,subagent,team,memory,artifact,context,desktop-pet,workflow,external-agent,message}-tool-identity.test.ts`
  改为「无回执的插件工具名原样显示 + 灰扳手」一份通用用例，平台工具保留断言（注意
  `topos/no-presentation-assertion`：断言 tone/icon 键，不断言文案颜色）。
- app：`test/shared/lib/agent-identity.test.ts`、`label-tables-prototype.test.ts`、
  `transcript/tool-presentation.test.ts` 中插件 id 段。
- acceptance：`test/host/memory-event-replay-wire.test.ts` 删；`subagent/team-event-replay-wire.test.ts` 中
  「canonical 先于 owner」的断言改为「owner 在场用 owner、缺席通用降级」；`session-replay-rpc.test.ts`、
  `materialization-recovery-wire.test.ts` 去掉回执/ownership 段。
- cli：`test/commands/replay.test.ts:387` 的 `memory.injected` 行；`test/package/layer-boundaries.test.ts`、
  host 同名用例中 ownership 相关边界条目。

**seq 漂移修正**：会话头使新会话 seq +1。粗扫 67 个测试文件用 `openSessionLog/forkSession`，其中 15 个含
字面 seq 断言（`seq: 1/2`、`replacesThroughSeq`、`targetSeq`、`atSeq`、`throughSeq`）。逐个修，不得把断言改宽。

**新增**（全部放 `test/` 镜像结构）：

1. core `test/session/log-protocol.test.ts`：
   - 空流首次 `append` 后 store 第一条是 `session.protocol{v:2}`，返回 range 不含头，`records()` 首条是头；
   - 无头的旧流（直接往 store 写两条 `user.message`）`records()`、`read()`、`append()`、`appendStaged()`、
     `forkSession({source})` 全部抛 `SESSION_PROTOCOL_UNSUPPORTED`，且 store 字节未变（追加被拒）；
   - 头 `v: 3` 同样拒绝，`v: 2, vMinor: 99` 放行（次版本照收）；
   - `appendStaged` 首批：工具展示回执 `targetSeq` 指向 assistant 消息而非头；
   - fork：child 第 1 条头、第 2 条 `session.forked`、种子从 3 起，父头不被复制，含 `replace` 的内联判定
     重基准后 `deriveMessages` 父子等价。
2. core `test/protocol/version.test.ts`：常量为 2，`checkVersion(1)` 返回 `relation: 'older'`。
3. host：v1 夹具会话 `replayHistory` 发出 `protocolUnsupported` notice，不发空 frames 信封；向它发送输入得到
   明确运行错误而非静默。
4. app：折叠函数对该 notice 置会话为不可打开、输入禁用（行为断言，非文案）。
5. cli：`topos replay <v1>` 退出码 `USAGE`、stderr 非空；`topos replay <v2 新会话>` 写读往返正常。
6. **空 catalog**：acceptance 现有空 catalog 夹具上新建会话 → 追加 `work.injected` 等裸事件 → 重放得到
   通用降级条目而不是 canonical 结构化条目，`deriveMessages` 对无 projector 的事件不进模型（与 §15 一致）。

**变异检验**（只对新增门禁）：把 `assertProtocol` 的首条判定改成恒真、把 range 剔头去掉、把
`FIRST_FORK_SEED_SEQ` 改回 2，各记录红了几条。纯删除部分以「删后受影响包 typecheck + test 通过」为证据。

## 6. 验证命令（只跑受影响包）

所有命令先 `cd /Users/custw/Documents/code/topos-worktrees/feat-plugin-hardcut-decisions`。

```bash
pnpm --filter @topos/core typecheck && pnpm --filter @topos/core test
pnpm --filter @topos/plugin-contract typecheck && pnpm --filter @topos/plugin-contract test
pnpm --filter @topos/plugin-runtime typecheck && pnpm --filter @topos/plugin-runtime test
pnpm --filter @topos/plugin-memory test
pnpm --filter @topos/ui typecheck && pnpm --filter @topos/ui test
pnpm --filter @topos/app typecheck && pnpm --filter @topos/app test
pnpm --filter @topos/host typecheck && pnpm --filter @topos/host test
pnpm --filter @topos/cli typecheck && pnpm --filter @topos/cli test
pnpm --filter @topos/plugin-acceptance test
pnpm --filter topos-desktop test -- legacy portable sidecar   # 不跑 rustc 两条（SDK 欠账）
pnpm --filter @topos/plugin-trajectory test
rg -n "legacyOwnership|LegacyOwnership|compatCapsule|projectCompatEvent|model-materialized|ui-materialized|legacyOwnedEventTypes|memory\.injected|legacyNativeEntryOf" packages tools --glob '!**/dist/**'   # 期望零命中（openspec 除外）
```

包名已核对：`@topos/plugin-acceptance`、`@topos/plugin-trajectory`、`topos-desktop`、`@topos/app`。

## 7. 与 A / C 切片的冲突点

- **A1（Host 删旧 kernel 轨、只认 catalog）**：同改 `topos-host/src/main.ts:446-470`（ownership store 与
  `installedRoot: plugins`）与 `plugin-runtime/src/filesystem-host.ts`（`discoverInstalled`、
  `beforeInstalledDiscovery`）、`installed-discovery.ts`。建议 **A1 先合**，B1.3 在其上删 ownership；若并行，
  B1.3 只删 ownership 相关行，不碰 installed discovery。
- **A3（Core 删旧 parser/trust/loader 与旧导出）**：同改 `core/src/index.ts` 导出块（B1 删 `MemoryInjectedEvent`
  `:241`、回执相关导出）。冲突是文本级，按先合者 rebase。
- **C1/C2/C3/C4/C5/C6**：都要把类型从 `core/src/session/types.ts`、`protocol/{work,work-sync,subagent,member,events}.ts`
  迁出；B1.1/B1.4 改的是同一批文件（头事件、删 `memory.injected`、删 `legacyNativeEntryOf`）。**B1 先合**，
  C 各片在 v2 上迁，避免每片都 rebase 一次协议改动。C2 不必再处理 `memory.injected`。
- **C8（External Agent）**：接收 `projectConversationReplay`/`projectConversationTextReplay`、Host
  `history-replay.ts:25,112-114`、`presentation-recovery.ts:18`、CLI `replay.ts:13,153-155`、`run --agent`
  的 legacy CLI compatibility。B1.2 改 `history-replay.ts` 的错误分支与 C8 改 projector 是同文件不同段。
- **D1**：`agent-identity.ts`/`process-names.ts` 平台条目最终应改为平台工具也写回执后整表删除；不在 B1。

## 8. 风险

1. **range 剔头漏一处**：`appendStaged`/`completeStaged` 用 `range.from` 推回执目标，漏剔会让每个新会话
   第一轮工具调用进入 `PROJECTION_MATERIALIZATION_CONFLICT`，会话直接卡死。新增用例第 1 组第 4 条必须先红后绿。
2. **v1 会话在 Host 的恢复循环**：`presentation-recovery.ts` 对读失败会反复调度；不拦会出现持续的
   「恢复失败」提示，掩盖真正原因。
3. **列表与统计变成下界**：`readSessionRecords` 已吞错为 `undefined` 并计入 unreadable，统计页会把全部
   旧会话算作「读不出」——语义正确但用户会看到数字骤降，UX 初稿需说明。
4. **删 canonical fallback 后的可见差异**：owner 停用的会话里 `work.injected` 等从结构化卡片降为通用条目。
   这是 §15 允许的降级，但属用户可见变化，需在 PR 里写明。
5. **Desktop 发行**：删 `stage-legacy-ownership-release.mjs` 后 `TOPOS_LEGACY_OWNERSHIP_RELEASE` 若仍在某处
   流水线设置，不会报错，只是无人读；`desktop-release.yml` 当前未引用，无需改。
6. **`v` 字段语义**：会话头 `v` 与帧头 `v` 同值同义，以后抬主版本两处一起生效——这是有意的，但需在
   version.ts 注释写清「会话日志与线上帧共用一个主版本」。
7. 没有 CI 门禁（CLAUDE.md 已知欠账），本片删除面大，提交前必须逐包跑 §6，不能只跑 core。

## 9. token 预估修正

| 子片                                           | 预估                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| B1.0 文档 + UX 初稿                            | 0.2–0.4 亿                                                                  |
| B1.1 Core v2 与会话头（含 15 个 seq 测试修正） | 0.8–1.4 亿                                                                  |
| B1.2 Host/App/CLI 提示 Wire                    | 0.5–0.9 亿                                                                  |
| B1.3 compat/ownership 链删除                   | 0.4–0.7 亿                                                                  |
| B1.4 Core 回执/fallback/memory.injected 删除   | 0.4–0.7 亿                                                                  |
| B1.5 UI/App 工具 fallback                      | 0.2–0.4 亿                                                                  |
| 合计                                           | **2.5–4.5 亿**（原 4–8 亿；External replay 两处转 C8，C8 预估 +0.3–0.6 亿） |

## 10. CLAUDE.md 协议条款建议文本

替换第 72 行：

> - **协议 v2**：会话日志与线上帧共用一个主版本（`protocol/version.ts`）。主版本拒收——帧在 codec 拒收，
>   会话在 `SessionLog` 按首条 `session.protocol` 拒收，旧主版本会话明确提示不可打开，不做部分解析或降级
>   重放；次版本照收；未知事件走逃生舱。加东西只准抬次版本。v1 会话已于 2026-10 断代（design §23.3），
>   不再为历史回放保留 codec、canonical fallback 或 compat 物化。

「模型可见即已记录」一条不变；建议在其后补半句：「新插件事件在写入时内联 `modelProjection`，投影只读
已封存判定。」——但这句要等 C 阶段第一个插件真正写出内联判定后再加，B1 不提前写成事实。
