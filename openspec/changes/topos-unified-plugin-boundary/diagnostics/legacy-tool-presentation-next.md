# 旧 v1 工具展示回退与历史物化诊断

> 诊断基线：`feat/unified-plugin-boundary`，`HEAD=8d412c94`（2026-10-05）。
> 本文只盘点 App、`@topos/ui`、CLI 的现状并给出后续切片；不修改生产代码，也不把已有
> `uiPresentation` 回执判成历史兼容已经闭合。

## 1. 结论

当前代码已经完成了**新调用的静态身份快照**的主干：manifest 声明 tool 的
`title/icon/presentation.tone`，`@topos/plugin-runtime` 将它物化为 `Tool.uiPresentation`，core 在首次
工具帧之后发实时回执，并在冻结的 `assistant.message` 旁以两阶段追加方式持久化
`topos.presentation.materialized`。App 收到回执后优先使用其中的 title/icon/tone。

但这只关闭了新记录的一半，尚未关闭三处断点：

1. `@topos/ui` 仍有两张按 tool id 点名的 title 与 icon/tone 表。它们不只服务旧日志；凡是缺回执的
   **实时、新日志、审批卡片或任意同名工具**都会命中，所以平台仍拥有插件私有展示知识。
2. App 的 `tool-input.ts` 仍按 tool id 解释入参，Work/Subagent/Team/Workflow/Memory 的摘要在**有回执的
   新记录上也照样走点名表**；现有回执只含 title/tone/icon，根本装不下已解析的 summary。
3. 设计 §15.1 已裁决的 `legacy-ownership-catalog`、tool-id tombstone、`compat.entry` 和 presentation
   compat digest 尚未落地。真正的旧 v1 日志没有 owner/display snapshot；当前 UI 表是在展示端猜 owner，
   不是受信历史迁移。

因此最终裁决应当是：

- **协议兼容必须保留的是旧日志的展示语义，不是 App/UI 中这两张点名表。**冻结的 v1
  `assistant.message` / `tool.result` value bytes 不能改；应由受信 ownership proof 找到原 owner 的受限
  compat materializer，追加通用 presentation receipt。
- **所有新调用必须只走 owner descriptor/materializer → 持久回执。**平台契约只认识闭合展示原子、
  不透明 owner/tool 标识和摘要值，不按任何插件 id 或工具名分支。
- **未知、无 proof 的旧 tool id 只能通用降级。**不能查当前已安装 manifest 猜 owner，也不能因为另一个
  插件今天注册了同名工具就重解释历史。
- `@topos/ui` 的 legacy 表只能作为迁移期间的临时保底，且必须先收窄到“已被 replay 明确标记为
  legacy-unmaterialized 的行”；当发行兼容胶囊覆盖完成后整表删除，不能改名后永久保留。

## 2. 当前真实调用链

### 2.1 已成立的新记录链

```text
plugin package.json / toposPlugin.declares.tools
  └─ title + icon.name + presentation.tone
      └─ plugin-runtime/agent-materialization.ts#manifestPresentationOf
          └─ Tool.uiPresentation（manifest 是权威，runtime 自报不一致即拒绝）
              ├─ core/composition/agent.ts#presentedEventSink
              │   └─ 首个 tool.pending/started/finished 后发实时 receipt
              └─ core/loop/presentation-materialization.ts
                  └─ assistant.message + pending + receipt + completed 两阶段持久化
                      └─ session/replay.ts 验 digest/targetSeq 后重放 receipt
                          └─ App transcript-model.ts
                              └─ tool-presentation-consumer.ts 按 runId+callId 写入行
                                  └─ @topos/ui toolIdentityOf 优先 receipt
```

关键事实：

- `packages/topos-plugin-runtime/src/agent-materialization.ts:47-87` 只从 manifest 物化
  `{title, icon, tone}`，并拒绝 runtime 工具自报不一致的 descriptor。
- `packages/topos-core/src/protocol/tool-presentation.ts:3-29` 明确用扩展事件逃生舱，不改冻结工具事件；
  当前 `ToolUiPresentation` 只有 title/tone/icon。
- `packages/topos-core/src/loop/presentation-materialization.ts:159-213` 将 owner、toolName、descriptorDigest
  与 presentation 一起封存在 pending/receipt；恢复读取 pending 中的原快照，不回查当前插件目录。
- `packages/topos-core/src/session/replay.ts:265-285` 只重放通过 target digest、callId 和完成批次校验的回执。
- `packages/topos-ui/src/shared/lib/agent-identity.ts:247-263` 的优先级是 receipt → 静态
  `TOOL_IDENTITY` → slate/wrench；title 则经 `toolLabelOf` 取静态表。

这条链证明新插件工具无需再进 UI identity 表，但不等于旧历史已经迁移，也不覆盖 summary。

### 2.2 旧 v1 为何不能凭当前 manifest 重建

旧日志里的 `ToolCallRecord` 只有 `callId/name/input`，`ToolResultEvent` 只有
`callId/name/output/...`；`run.tools` 当前也只存 `name/description/inputSchema`
（`packages/topos-core/src/session/types.ts:99-135,301-312`）。它们没有：

- 当时的 owner；
- 当时的 title/icon/tone；
- 当时采用的展示/摘要 materializer 版本或 digest；
- 已解析 summary；
- “这是旧记录缺回执”还是“新工具没有声明展示”的可区分标记。

所以从今天的 manifest 反查同名工具不是历史重建，而是用当前安装状态重解释过去。插件卸载、升级、换名，
或另一插件复用同名 id 后，结果都会漂移。设计 §15.1 已给出唯一安全归属：发行签名的
`legacy-ownership-catalog`/portable proof 先建立 append-only
`toolId → {ownerPluginId, presentationCompatDigest}` claim；manifest 只能对账和提供 digest 匹配的 capsule，
不能自己创建 claim。

### 2.3 当前缺口不是“回执偶尔没有”

`openspec/changes/topos-unified-plugin-boundary/tasks.md` 的 2.3a、3.11a、3.11b、3.11d 仍未完成；生产源码搜索也
没有 `legacy-ownership-catalog`、`ownedLegacyEventTypes` 或 `presentationCompatDigest` 实现。因此：

- 新调用已有 descriptor 的工具可以持久化 identity receipt；
- 旧 v1 调用仍只能由 App/UI 点名猜展示；
- 未进旧表的历史工具退为裸 tool id；
- 卸载后的 late import 没有受信 capsule 可补回执；
- 当前静态表没有 owner/digest 约束，无法阻止同名重解释。

## 3. title/icon/tone 点名表盘点

两张表是同一笔债的两半：

- `packages/topos-ui/src/shared/lib/process-names.ts:8-56#TOOL_LABELS`：tool id → title；
- `packages/topos-ui/src/shared/lib/agent-identity.ts:180-245#TOOL_IDENTITY`：tool id → tone/icon。

App 的 `src/shared/lib/{process-names,agent-identity}.ts` 只是重导出 `@topos/ui`，所以这不是两份实现。
`ProcessCard` 与 Active Dock 最终都经 `processIdentityOf/processTitle` 消费它们。

### 3.1 本轮指定的七个 owner

| 真正 owner | UI 点名 tool id                                                                     | title/icon/tone 当前来源                 | 新调用现状           | 旧 v1 兼容终态                                            |
| ---------- | ----------------------------------------------------------------------------------- | ---------------------------------------- | -------------------- | --------------------------------------------------------- |
| Work       | `work_create`、`work_update`、`work_query`、`work_waive`                            | 两张 UI 表；manifest 已有四份 descriptor | receipt 可覆盖三字段 | 发行 claim + Work compat capsule 追加 receipt；删 UI 四项 |
| Subagent   | `subagent_start`、`subagent_wait`、`subagent_experts`                               | 两张 UI 表；manifest 已有三份 descriptor | receipt 可覆盖三字段 | Subagent compat capsule；删 UI 三项                       |
| Team       | `blackboard_write`、`blackboard_read`、`team_start`、`team_create`、`expert_create` | 两张 UI 表；manifest 已有五份 descriptor | receipt 可覆盖三字段 | Team compat capsule；删 UI 五项                           |
| Workflow   | `workflow_load`、`workflow_start`、`workflow_list`                                  | 两张 UI 表；manifest 已有三份 descriptor | receipt 可覆盖三字段 | Workflow compat capsule；删 UI 三项                       |
| Memory     | `memory_write`、`memory_search`、`memory_update`、`memory_remove`                   | 两张 UI 表；manifest 已有四份 descriptor | receipt 可覆盖三字段 | Memory compat capsule；删 UI 四项                         |
| Context    | `blob_read`                                                                         | 两张 UI 表；manifest 已有 descriptor     | receipt 可覆盖三字段 | Context compat capsule；删 UI 一项                        |
| Artifact   | `artifact_draft`、`artifact_publish`、`artifact_read`、`artifact_search`            | 两张 UI 表；manifest 已有四份 descriptor | receipt 可覆盖三字段 | Artifact compat capsule；删 UI 四项                       |

合计 24 个插件私有 tool id。`packages/topos-ui/test/shared/lib/*-tool-identity.test.ts` 已逐 owner 明写
“无回执的 v1 历史走 legacy fallback”以及“持久快照优先”，所以这些命中不是死代码。但这些测试只证明
表能查到，不证明 owner/proof/digest、真实 replay 或卸载后兼容，属于临时兼容行为测试，不是最终 Wire。

### 3.2 其他仍在 UI 点名表中的 owner

| 真正 owner/类别       | UI 点名 tool id                                                                                                                                   | 判定                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| External Agent 主工具 | `external_agent_list`、`external_agent_dispatch`、`external_agent_send`、`external_agent_inspect`、`external_agent_wait`、`external_agent_cancel` | manifest 已有 descriptor；旧记录仍应由其 compat capsule 物化，不应留 UI 六项                                                                                                                   |
| External Agent 对话桥 | `conversation_read`、`agent_list_participants`、`agent_post_message`、`agent_handoff`                                                             | owner 包 `src/presentation.ts:350-373` 已能为动态 MCP 事件发 receipt；UI 四项只剩无 owner 约束的旧回退，应纳入同一 owner 的 compat claim                                                       |
| Desktop Pet           | `desktop_pet_install`                                                                                                                             | manifest 已有 descriptor；旧记录由 Desktop Pet compat capsule，删 UI 一项                                                                                                                      |
| core/platform 工具    | `Read`、`Write`、`Edit`、`Bash`、`PowerShell`、`BackgroundOutput`、`BackgroundKill`、`Glob`、`Grep`、`ask_user`                                   | 不属于插件侵入，但当前 core 工具没有 `uiPresentation`，**新调用仍依赖 UI 表**，违反 design §4.1 的 platform-owned descriptor 单轨；应由平台 catalog 走同一 receipt，旧记录 owner 记为 platform |

External Agent 两组共 10 项，加 Desktop Pet 1 项；连同指定七 owner，当前 UI identity/label 表中共有 35 个
插件私有 id。core/platform 另有 10 项。

现有其他插件的工具——Automation、App Theme、Assistant Channels、Image、Skill、Wiki、MCP 动态工具等——
没有进入这两张 UI 表，这是正确方向：新调用靠 descriptor/receipt，未知旧记录只能通用降级，不能为了
“旧日志好看”继续往共享 UI 补 id。若它们在 receipt 上线前已有已发行日志，应该补发行 proof/capsule，
而不是补 App 表。

### 3.3 与本诊断相邻但不属于“旧工具记录回退”的点名

以下同样需要后续迁移，但不能伪装成删除 identity 表即可解决：

- `packages/topos-app/src/features/conversation/ui/activity/ActiveDock.tsx:63-78` 用
  `toolIdentityOf('work_create')` 给 task 浮坞借身份。这是 Work UI 语义硬编码，不是历史工具行回退；应由
  task/card descriptor 或 owner surface 提供。
- `packages/topos-app/src/features/conversation/ui/requests/RequestCard.tsx:249-255` 对 live approval 的
  `toolName` 调 `toolLabelOf`。审批请求不是旧日志工具行，当前 request payload 又没有 presentation snapshot；
  应在通用 request envelope 中封存同一个 call presentation，不能继续借 legacy 表。
- `packages/topos-app/src/features/conversation/model/transcript/transcript-groups.ts:65-95` 点名
  `subagent_start` 做“派出工具行给子代理卡让位”；`use-team-board.ts` 点名 blackboard 工具更新未读状态。
  这是领域事件关联/去重规则，不是 title/icon/tone/summary。终态应由 owner 投影出的通用关联/替代 descriptor
  或 transcript-card surface 表达，不能塞进 presentation title contract。
- `packages/topos-ui/src/shared/lib/process-names.ts:79-90#PLAIN_TOOL_OUTPUT` 点名命令/搜索工具选择纯文本渲染。
  它是 output media kind，不在本轮四字段范围；最终应成为 platform-owned tool output descriptor，不能因
  identity 表删除而漏掉。

## 4. summary 点名表盘点

`packages/topos-app/src/features/conversation/model/transcript/tool-input.ts:131-196#SUMMARIES` 是当前最明确的
App 领域侵入。它不读取 `uiPresentation`，所以即使 title/icon/tone 已经由 receipt 封存，以下 14 个
插件工具的新旧调用仍由 App 按名字解释：

| owner    | 点名 tool id                                                      | App 私自拥有的解释                                                                    |
| -------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Subagent | `subagent_start`、`subagent_wait`                                 | 解释 `expert/task/id`；回查 subagent id→expert；再套内置专家显示名                    |
| Work     | `work_create`、`work_update`、`work_query`、`work_waive`          | 解释 `items/title/id/status`；回查 work id→标题；把领域状态翻成人类状态并拼接迁移箭头 |
| Memory   | `memory_write`、`memory_search`、`memory_update`、`memory_remove` | 解释 `title/key/query/id` 的优先级                                                    |
| Team     | `blackboard_read`、`blackboard_write`                             | 解释 `team/title` 并拼接                                                              |
| Workflow | `workflow_load`、`workflow_start`                                 | 解释 `name/id` 的优先级                                                               |

Artifact 与 Context 当前只有 title/icon/tone fallback，没有专用 summary；Team 的
`team_start/team_create/expert_create`、Subagent 的 `subagent_experts`、Workflow 的 `workflow_list` 也没有。
这不代表它们应该补 App 分支，而是 owner 决定“无摘要”或经 materializer 给出摘要。

同一表还点名七个 core 文件/命令工具与 `ask_user`：`Read/Write/Edit/Bash/PowerShell/Glob/Grep/ask_user`。
core/platform owner 也应走相同 materializer contract，App 不该保留第二套解析器。

`toolInputFieldsOf` 在 `tool.started` 看到 input 时立即运行上述函数，并在 progress/finished 帧上保留结果。
这造成两个实质问题：

1. summary 没有落盘；同一历史在新 App 版本、不同语言或表被修改后会显示不同内容。
2. `workTitle`、`expertName` 由 App 扫当前 transcript 行回查，摘要结果取决于消费端已投影顺序；它不是
   owner 写入时封存的事实，也无法由 CLI 等另一消费者一致重建。

CLI 的 `packages/topos-cli/src/view/translate.ts:40-149#summarizeInput` 不按工具名分支，而是用通用
`BRIEF_KEYS`、`HEAVY_KEYS` 和 JSON 降级；因此 CLI **没有插件 owner 的 summary 点名表**。这条通用降级可以
保留，但它不等价于 owner materialized summary，只应在没有可信 receipt 时使用。

## 5. 必须兼容与可以删除的边界

| 对象                                                       | v1/历史约束                                                  | 是否必须保留当前平台点名实现 | 正确终态                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------ |
| 已落盘 `assistant.message.toolCalls` / `tool.result` value | v1 冻结，不能补字段、改名或改 bytes                          | 否                           | 原事件不动，追加 targetSeq+digest 绑定的 presentation receipt                  |
| 已发行 tool id 的历史 owner                                | 必须稳定，卸载后不能让另一插件复用并重解释                   | 否                           | 签名 legacy ownership claim + append-only tombstone；manifest 只对账           |
| 旧 title/icon/tone 展示语义                                | 行为等价迁移应保留                                           | 否                           | 原 owner compat capsule 物化闭合 identity receipt                              |
| 旧语义 summary                                             | 若现有产品已展示，迁移验收应保留行为；但不是原 v1 event 字段 | 否                           | owner compat materializer 从旧 input/相关旧事实产生已解析 summary receipt      |
| 未知且从未登记的旧 tool id                                 | 必须能重放，不得猜 owner                                     | 不得新增点名                 | raw name + generic icon/tone + generic safe input summary；明确 source=unknown |
| 新插件/新工具                                              | 没有旧 v1 兼容理由                                           | 绝对不允许                   | manifest descriptor + runtime materializer + 持久 receipt；缺声明即通用降级    |
| core/platform 工具                                         | 旧记录同样要兼容；新记录由 platform owner 负责               | 否                           | platform catalog descriptor/materializer 走同一协议，不在 UI 留表              |

最关键的反例是：“把 `TOOL_LABELS` 搬到 `legacy-tool-labels.ts` 就算兼容完成。”这只改变文件名；它仍由 App
按裸 tool id 猜 owner，仍无法验证 digest，仍会污染实时和新日志。真正允许删表的门槛是：replay 已根据
受信 proof 补出与新调用同形的 receipt，App 不再知道它来自 legacy。

## 6. 不含插件 id/工具名的平台通用方案

### 6.1 契约只表达闭合展示值，不表达领域规则

在现有 `ToolUiPresentation`/receipt 之上增加一个版本化、闭合的调用展示快照，例如：

```ts
interface ToolCallPresentationV2 {
  readonly version: 2;
  readonly identity: {
    readonly title: string;
    readonly tone: string;
    readonly icon: string;
  };
  readonly summary?: string;
  readonly details?: {
    readonly kind: 'json' | 'plain' | 'markdown';
    readonly text?: string;
  };
}
```

字段名只是示意，实施时应复用 design §12.4 的闭合 descriptor atoms，而不是再造平行 schema。平台代码可以
携带 opaque `owner`/`toolName` 做归因和 digest，但**任何分支不得比较其值**。owner 工具注册面提供纯
presentation materializer：输入是本次调用的 input 与其 owner 已持有的只读运行上下文，输出是上述闭合
值；平台只做 schema、大小、字符与 descriptor 版本校验。

不能把 summary 做成 App 执行的 JSONPath/template DSL。Work 的 id→标题、Subagent 的 id→expert、领域状态
翻译已经证明摘要不只是“取第一个字符串字段”；扩张 DSL 最终会在平台复刻插件领域。由 owner 在写入侧
解析并封存**结果值**更简单，也保证重放不执行插件代码。

### 6.2 写入与恢复沿用现有两阶段门禁

新调用：

1. catalog/manifest 决定声明 authority；runtime 将 owner materializer 与 Tool 绑定并盖 generation guard；
2. 模型给出 tool call 后、发布调用前，owner materializer 产生 call presentation；
3. `appendPresentedAssistantMessage` 把最终 presentation、owner、tool name、materializer digest 一起封进
   pending；receipt digest 覆盖完整 presentation，不只覆盖 identity；
4. 原 `assistant.message` bytes 不改；receipt 完成前 publication gate 不发布这条调用；
5. 崩溃恢复只读 pending 中已封存的 presentation，不重新调用当前插件，也不读取当前 manifest；
6. 实时和 replay 向 App/CLI 发同一种通用 receipt。

旧 v1：

1. 先验证发行 `legacy-ownership-catalog` 或导入包携带的 portable proof；
2. 按 tool id claim 找到**指定 digest**的受限 compat capsule；行为插件 disabled/卸载不影响只读历史兼容；
3. capsule 只读取目标旧记录及被声明允许的既有历史事实，产生闭合 presentation；没有网络、工具、模型、
   AppEffect 或任意宿主服务；
4. 通用层按 `{receiptKind, sessionId, targetSeq, targetEventDigest}` 幂等追加 receipt；canonical bytes 冲突
   fail-closed；
5. 重放只读 receipt。capsule 以后缺席时可按 tombstone 请求原 digest，不能让新 owner 接管。

### 6.3 消费端只保留三档来源

App/UI/CLI 的通用投影只处理：

1. `materialized`：校验通过的持久/实时 receipt，直接渲染；
2. `generic`：工具明确没有 presentation 或未知新工具，显示 raw name + 通用扳手/类别 + 安全通用摘要；
3. `legacy-pending`：已证明属于旧 v1、但 compat receipt 尚未完成，显示会话级 materialization pending，
   不把裸行发布到 transcript。

不应再存在“缺 receipt 且名字恰好在表中就套官方皮肤”这一第四档。这样插件停用、卸载、generation
切换和同名冲突都不会把 retained snapshot 污染到下一轮。

### 6.4 审批与浮坞不要借历史表

- 通用 approval/request envelope 应带当前调用的同一份 presentation snapshot 或不可伪造引用；
  `RequestCard` 只消费 snapshot，缺席时 raw tool name 通用降级。
- Work task 浮坞不是 tool call。它应消费 task row 自带的闭合 identity/presentation 或 Work owner surface，
  不能再用 `work_create` 作为间接主题 token。

## 7. CLI 的精确结论

CLI 当前没有 Work/Memory 等 tool-id→title/icon/tone/summary 表：

- `translateEvent(tool.started)` 原样使用 `event.name`，category 来自通用 `ToolKind`；
- `summarizeInput` 只按通用候选字段和重字段集合降级；
- render model 按 callId 合并，不认识插件 owner。

但 CLI **也没有消费 presentation receipt**。`translateEvent` 对所有 `$unknown` 都生成“收到本端不认识的事件”
note；`topos.presentation.materialized` 正是 `$unknown`。因此同一持久 receipt 在 App 能更新工具身份，在 CLI
只会成为额外未知事件提示，工具行仍显示 raw name。后续通用 Wire 必须补：

- view translator 识别通用 receipt schema，而非具体 owner/tool；
- render model 按 runId/callId 更新已有工具行的 identity/summary；
- metadata receipt 不再作为未知业务 note 重复输出；
- 缺 receipt 时继续使用现有 generic `summarizeInput`，不增加任何插件表。

这不是要求终端画与 App 相同的图标，而是要求两端从同一份历史快照取得 title/summary，且 presentation
metadata 不冒充用户可见事件。

## 8. 可独立提交的实施切片

### P0：先补通用 call presentation，不动旧 UI 表

- **Red**：用 synthetic owner/tool（禁止官方 id）声明 identity + summary materializer；真实 agent run 必须在
  `assistant.message` 旁持久化完整 receipt，live 与 replay 得到相同快照。
- **Green**：扩展 node-api/runtime/core 的通用 materializer 与 receipt；manifest/runtime authority、
  generation guard、大小上限、pending/recovery/digest 全部复用现有机制。
- **Wire**：Host 与 CLI 两个真实组合根各从 catalog 激活 synthetic 插件，实际跑一轮、关进程、重开日志，
  比对 receipt source 与结构等价。
- **旧路径**：本批暂不删表，但新增 owner/tool 不得进入 UI/App/CLI；静态门禁先阻止表增长。

### P1：逐 owner 搬 summary materializer

可按冲突面拆成四批：

1. Work（四摘要，含 id→标题与状态）；
2. Subagent + Team（各自 owner，合并只因 App lookup 热点相同）；
3. Workflow + Memory；
4. core/platform 工具（含 `ask_user`）。

每批 owner 测试覆盖输入缺字段、超长、恶意值和 lookup 缺席；真实 Wire 断 receipt 中的 summary 来源是
materializer。迁一项就从 `SUMMARIES` 删除一项；不得先留“双轨兜底”，否则测试会假绿。Artifact/Context
若 owner 决定无摘要，显式产出 none/缺席，不新增 App 分支。

### P2：落地 v1 tool ownership proof 与 compat capsule

- 生成并签名 `plugin-catalog/compat/legacy-ownership-catalog.json`，覆盖本文件列出的旧 id、platform owner 与
  `presentationCompatDigest`；输入必须来自发行 ledger/受信历史 manifest，不从当前 discovery 猜。
- 每个 owner 提供独立受限 `compat.entry`；先迁 title/icon/tone，再迁现有 14 项插件 summary。
- fresh import 先验证 portable proof，再加载 capsule；disabled/uninstalled 只影响行为，不影响历史只读兼容。
- 追加 tombstone 后 id 永不转让；未知 id 通用降级。

### P3：App/@topos/ui 删除点名表

顺序必须是：

1. replay 明确区分 materialized/generic/legacy-pending，避免把真实 pending 当 generic；
2. `processIdentityOf/processTitle` 只读 receipt 或 generic fallback；
3. 删除指定七 owner、External Agent、Desktop Pet 的 `TOOL_LABELS/TOOL_IDENTITY` 项；
4. platform tools 接上 descriptor 后删余下 identity/label 项；若表为空，删除整个表与按名查表函数；
5. 删除 `tool-input.ts#SUMMARIES` 和 `ToolNameLookup`，保留与 tool id 无关的 JSON 安全展开/长度限制；
6. RequestCard 改读 request snapshot；ActiveDock task identity 改读 task descriptor；
7. 将现有 `*-tool-identity.test.ts` 替换为 receipt source/compat replay 行为测试，不断言静态文案或颜色。

### P4：CLI 消费通用 receipt

- translator 识别通用 presentation receipt；view event 携带 callId + 闭合 presentation；
- render model 更新原工具行，实时/回放一致；
- receipt 本身不输出 unknown note；
- 保留 generic safe summary；不添加 owner/tool id 表。

## 9. 最终静态扫描

扫描应从 owner manifest/发行 claim **派生禁用 token**，而不是在测试里再手抄一张会漂移的官方 id 表。
最低门禁：

```bash
# App/UI/CLI 生产源码不得出现发行 catalog 中插件拥有的 legacy tool id。
rg -n "<由 legacy ownership catalog 生成的精确 alternation>" \
  packages/topos-app/src packages/topos-ui/src packages/topos-cli/src

# 平台生产代码不得重建 title/icon/tone/summary 点名表。
rg -n "TOOL_LABELS|TOOL_IDENTITY|SUMMARIES|toolLabelOf\('" \
  packages/topos-app/src packages/topos-ui/src packages/topos-cli/src

# presentation receipt 必须有三个生产消费者：live emit、persistent replay、App/CLI generic consume。
rg -n "toolPresentationReceipt" \
  packages/topos-core/src packages/topos-app/src packages/topos-cli/src
```

允许命中只有：

- owner 插件自己的源码/manifest/compat capsule；
- 签名 `plugin-catalog/compat` 资产及其生成器；
- 明确的历史 fixture。fixture 必须放在专用 test data，不得被生产 App import。

`transcript-groups.ts`、team board 等行为点名应有另一条 owner projection/surface 扫描，不能因为不属于
四字段就永久豁免。

## 10. 真实 replay Wire

单元测试手造 `$unknown` receipt 不够。每个批次至少保留以下纵切：

1. **新记录**：从真实 catalog 激活 owner，模型发工具调用；断 EventStore 连续出现
   `assistant.message → presentation.pending → presentation.materialized → presentation.completed`，App 与 CLI
   都从 receipt 更新同一 callId。
2. **进程重启**：清空内存 registry，重新打开日志；不激活行为插件仍能只读 receipt，title/summary 与原轮
   一致。
3. **插件升级**：记录 v1 descriptor 后把当前 manifest/materializer 改成 v2；旧日志仍显示 v1 snapshot，
   新调用显示 v2。
4. **插件停用/卸载**：已有 receipt 仍可读；新调用不再获得工具；late import 的旧 v1 日志只接受 tombstone
   指定的 compat digest。
5. **真正旧 fixture**：直接装入 receipt 上线前的 v1 原始日志 bytes，经 ownership proof + capsule 追加 receipt；
   再重启 replay，App/UI/CLI 不访问当前 manifest 也得到相同结构。
6. **未知/冲突**：未知 tool id 不猜 owner；同 id 被新插件认领、proof 签名无效、digest 不符、同 target 两份
   非字节相同 receipt 均 fail-closed，并且不发布半条 transcript row。
7. **fork/import**：seq 重映射后 receipt 的 targetSeq/digest 重新绑定；presentation 内容与 compat digest 保持，
   父子 replay 等价。

测试断言应落在 `source=materialized|generic|legacy-pending`、receipt identity、行是否发布、App/CLI 结构等价
上，不断具体中文 title、色值或 CSS。文案/图标像素由 owner 自测和视觉验收负责。

## 11. 手工变异清单

每个变异逐字节恢复，并记录精确红灯：

1. 删除 `appendPresentedAssistantMessage` 的 receipt completion：新记录 Wire 必须因 pending/不可发布变红。
2. 恢复时改为读取当前 manifest：插件升级/卸载 replay 必须变红。
3. digest 只覆盖 identity、不覆盖 summary：篡改 summary 的冲突测试必须变红；若不红说明完整性范围不足。
4. App 把缺 receipt 的同名工具重新送进 legacy 表：synthetic 同名/未知 owner 测试必须变红。
5. ownership proof 验证前先执行 installed compat：恶意 installed owner 抢占旧 id 的测试必须变红。
6. 删除 tombstone 或允许卸载释放 claim：late import 被新 owner 重解释的测试必须变红。
7. compat capsule 读取网络/模型/当前插件状态：受限能力测试必须变红。
8. CLI 把 receipt 继续翻成 unknown note：真实 replay 的“metadata 不占用户行”测试必须变红。
9. summary materializer 改回 App `SUMMARIES`：平台静态扫描必须变红。
10. 去掉 receipt 的 runId/callId 归组任一维度：跨 run 重复 callId Wire 必须变红。

## 12. 完成判据

以下条件同时成立才可关闭本断点：

- `TOOL_LABELS`、`TOOL_IDENTITY`、插件专用 `SUMMARIES` 从 App/`@topos/ui` 生产代码物理删除；
- App/CLI 没有官方插件 id、tool id 或字段解释分支；
- core/platform 自带工具也经 platform-owned descriptor/materializer 走同一 receipt；
- 新调用的 identity + summary 已持久化，live/replay、App/CLI 结构等价；
- 所有已发行旧 v1 tool id 有签名 owner claim、presentation compat digest 与可取回 capsule；
- disabled/uninstalled/upgrade/late import/fork 均由真实 Wire 覆盖；未知和冲突 fail-closed；
- 静态扫描从权威 catalog 派生，新增插件无需改 App、UI、CLI 测试词表；
- `RequestCard` 与 task Active Dock 不再借 legacy tool 表；行为型点名另有 owner projection/surface 清理切片。

在这之前，“receipt 优先于 fallback”只能算迁移中的双轨，不是内核与应用彻底分离。
