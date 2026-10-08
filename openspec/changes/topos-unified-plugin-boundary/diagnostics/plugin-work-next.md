# `@topos/plugin-work` 下一轮迁移诊断

> 日期：2026-10-06<br>
> 范围：只读扫描 `core / host / app / cli / desktop`，并追到直接依赖 Work 落点的官方插件与 Acceptance。<br>
> 本文不修改业务代码，不把“包名归零”误写成“领域归零”。

## 结论

Work 还没有完成迁移。当前状态不是“只剩冻结 v1，无法继续”，而是三层不同性质的欠账叠在一起：

1. **可立即迁出的 Core 路径字段**：`WorkspacePaths.work` 仍由 Core 定义和构造，Work、Team、
   External Agent 及测试直接读取。它不属于冻结协议，也不依赖 compat/surface，是当前最小、独立、
   可完整关闭的纵切。
2. **Host 生产装配基本已归零，但测试所有权未归零**：Host 没有 Work 生产 import、专用 RPC 或
   `work-*` 实现文件；残留是官方插件测试、官方 id、Vitest/TS alias 与 devDependency。台账中
   “host 工作项 RPC/运行胶水”已经失真，应改为“Host 测试/metadata 所有权”。
3. **真正的大头在 Core 冻结协议和 App 展示状态机**：`work.delta` / `work.focus`、
   `work.injected`、Work replay kind、App 工作树/任务行/活动面板，以及无 receipt 的四个旧工具名。
   这些不能靠把类型从 Core import 改成 Work import解决；必须先完成通用 UI presentation、
   `transcript-card`、legacy ownership proof / compat receipt，再删旧分支。

当前精确 Work **包身份**扫描为 `core/host/app/cli/desktop = 0/16/0/0/0`，而台账仍写
`0/22/0/13/0`。这说明台账计数已经滞后，也再次证明包名计数只能防 direct import，不能证明领域
字节、复制类型、事件名或状态机已经迁出。

## 一、当前调用链与所有权断点

### 1. Work owner 已经拥有的运行链

`packages/topos-plugin-work/package.json`
→ manifest 声明 4 tools、2 prompts、`work.injected`、2 interceptors、run、executor slot
→ `src/plugin.ts` 注册贡献
→ `src/runtime.ts#workRunContribution`
→ attachment 自建 JobManager、WorkStore、executor scope
→ `src/publish.ts` 生成 `work.delta`
→ `src/runtime.ts` 生成 `work.focus`
→ Host/CLI 只消费通用 run/agent/tool/interceptor contribution。

这条运行装配已经是正确方向。剩余断点位于它的输入/输出边界，而不是再造一套 Host Work runtime。

### 2. Core 路径字段：非冻结、可立即迁出

定义链：

- `packages/topos-core/src/scope/home.ts`
  - `WorkspacePaths.work`
  - `buildWorkspacePaths()` 中的 `path.join(dir, 'work')`
- `packages/topos-core/test/scope/home.test.ts`
  - 精确形状仍断言 `work` 字段。

生产消费者：

- `packages/topos-plugin-work/src/runtime.ts`
  - `createWorkStoreFor()` 创建 EventStore；
  - `workCoordinatorFor()` 以该目录构造进程内协调键。
- `packages/topos-plugin-team/src/runtime.ts`
  - 黑板 EventStore 与未读游标根目录。
- `packages/topos-plugin-team/src/node/team-control.ts`
  - 团队控制面的黑板读取与游标。
- `packages/topos-plugin-external-agent/src/service.ts`
  - fallback WorkStore 的持久化根。

测试消费者还包括 Work/Team 自测、Host 的 `prebuilt-team-charter.test.ts`，以及 Acceptance 的
`memory-work-wire.test.ts`、`work-executors-wire.test.ts`。

这不是平台路径。磁盘格式 `<workspace>/work` 可以保持不变，但目录名与派生函数应由 Work owner
拥有，形态与已经完成的 `workflowRootOf(workspace.scope.dir)` 一致。

### 3. Core 冻结协议与 replay：名字/字节冻结，不等于实现必须留在 Core

#### 3.1 实时事件

- `packages/topos-core/src/protocol/work.ts`
  - `WorkItemView`、状态/作用域/豁免闭集；
  - `WorkDeltaEvent`、`WorkFocusEvent`；
  - `workDeltaEvent()`、`workSnapshotEvent()`、`workFocusEvent()`。
- `packages/topos-core/src/protocol/work-sync.ts`
  - diff/apply 与失步语义。
- `packages/topos-core/src/protocol/events.ts`
  - 把 `work.delta` / `work.focus` 放入 `KnownAgentEvent` 和 `KNOWN_EVENT_TYPES`。
- `packages/topos-core/src/protocol/index.ts`
  - 公开转出 Work codec。

当前 producer 是 Work：`publish.ts` 依赖 Core diff/snapshot，`runtime.ts` 依赖 Core focus 构造器。
当前 consumer 是 App：直接从 Core import Work 类型与 apply reducer。因此现在删除 Core codec 会同时
打断两端。

冻结要求仅是：线上事件名和 value bytes 不变。正确终态应是 Work 自己持有旧 codec，向 Core 的
通用未知事件逃生舱/受控 legacy publication 写出同字节；App 只消费封存的通用 presentation，不能
改成直接 import Work 包，否则只是把侵入从 Core 挪到 App。

#### 3.2 会话事件与模型/观察投影

- `packages/topos-core/src/session/types.ts`
  - `WorkInjectedEvent` 与 `SessionEvent` 联合成员。
- `packages/topos-core/src/session/index.ts`、`src/index.ts`
  - 类型 re-export 与“冻结所以必须留 Core”的旧注释。
- `packages/topos-core/src/observability/replay.ts`
  - `legacyNativeEntryOf()` 的 `work.injected → {kind:'work'}` canonical fallback。
- `packages/topos-core/src/observability/types.ts`
  - `ReplayEntryContent.kind = 'work'` 及 `workIds`。
- `packages/topos-core/src/observability/replay-entry-validation.ts`
  - Work replay shape 与字段白名单。
- `packages/topos-core/src/session/model-visible.ts`
  - 仍保留 Work 冻结事件的历史说明；实际 projector 已由 Work 注册。

Owner 侧已有 `packages/topos-plugin-work/src/events.ts`，能够生成与 Core fallback 等价的模型投影和
replay entry，但它仍从 Core import `WorkInjectedEvent` / `ReplayEntryContent`。这里的删除受
`2.3a + 3.11a/b/e + 3.8b` 阻塞：必须先有受信 legacy owner claim、逐事件 model/UI receipt、
publication gate 和缺 capsule 时 fail-closed，不能直接删 fallback。

### 4. App：不是一个 reducer，而是一组相互耦合的 Work/Team/Subagent 状态机

实时链：

`Host ServerFrame`
→ `app/composition/live-state.ts#applyFrameToSession`
→ 一路 `foldWorkFrame()` 写 `LiveState.workTrees`
→ 另一路 `transcript-model.ts#applyEvent()` 按 `work.delta/work.focus` 分支
→ `transcript-work.ts` 生成/更新 `GuiRow.kind = 'task'`
→ `TaskListCard` / `ProcessCard` / `AppTranscript`
→ `active-dock.ts`、`team-activity-data.ts`
→ `ActiveDock` / `TeamActivityPanel`
→ `AppWorkspace` / `ConversationWorkspace` / `ConversationMonitor` / `ConversationInspector`。

核心文件族：

- 状态：`live-state.ts`、`conversation-selection.ts`、`activity/work-tree.ts`、
  `conversation-work-tree.ts`；
- 转录：`transcript-model.ts`、`transcript-work.ts`、`transcript-types.ts`、`tool-input.ts`；
- 活动：`active-dock.ts`、`team-activity-data.ts`；
- UI：`TaskListCard.tsx`、`ActiveDock.tsx`、`TeamActivityPanel.tsx`、`ProcessCard.tsx`、
  `ProcessShell.tsx`、`AppTranscript.tsx`；
- 组合：`AppWorkspace.tsx`、`ConversationWorkspace.tsx`、`ConversationMonitor.tsx`、
  `ConversationInspector.tsx`、`conversation-monitor-model.ts`。

最难的耦合不是渲染，而是“一件事一张卡”：`transcript-work.ts` 与 `active-dock.ts` 会按
`assignee`、member/subagent card 是否已到场，删除或保留 task row。把 Work 单独做成 iframe 而 Team/
Subagent 仍由 App reducer 处理，会重新产生重复卡和状态分叉。

目前 contract 虽声明 `transcript-card`，但 App 没有任何该 slot 的消费点；现有 surface host 只真正接了
route/settings/composer-addon/conversation-overlay/input-request。Work manifest 的 `surfaces` 仍为空。
所以 App Work 迁移的前置条件不是“写一个 Work UI 包”，而是：

1. 完成 4.4 的 `transcript-card` 宿主；
2. 完成 4.6a/4.6b 的 descriptor/surface-instance、持久 UI receipt、`presentation.read`；
3. 对跨 Work/Team/Subagent 的同实体替换定义通用稳定 identity/replace 语义，或由一个 owner 在写入时
   封存已经裁决好的展示结果；不能把三个插件名或 assignee 值再塞回 App 通用层。

### 5. 四个旧工具名：新调用已 owner 化，旧记录仍侵入 App/shared

新调用的 title/icon/tone 已由 Work manifest 与持久 receipt 封存，这部分已完成。仍有：

- `packages/topos-app/src/features/conversation/model/transcript/tool-input.ts`
  - 按 `work_create/update/query/waive` 解释参数，并回查工作项标题；
- `packages/topos-ui/src/shared/lib/process-names.ts`
  - 四工具标题 fallback；
- `packages/topos-ui/src/shared/lib/agent-identity.ts`
  - 四工具 tone/icon fallback；
- 相应 App/UI 测试。

这些是无 receipt 的裸 v1 tool records 的兼容层，删除受 3.11d 的 append-only
`toolId → owner/presentationCompatDigest` tombstone 与通用 summary materializer 阻塞。当前
`ToolPresentationReceipt` 只封存 title/tone/icon，不封存 Work 参数摘要；因此只完成 tombstone 仍不足以
删 `tool-input.ts` 的四个分支，owner 必须能在写入时物化并持久化安全摘要。

### 6. Host：生产代码已无 Work 专用装配，残留主要是测试

当前 Host 生产源码没有 `@topos/plugin-work` import，也没有 Work 专用 RPC 或 `work-*` 实现文件。
剩余生产命中主要是历史注释，以及 External Agent 自己 DTO 中的 `workItemId`；后者属于 External Agent
迁移，不应伪装成 Host Work runtime。

Host 的 16 个精确 owner 身份命中位于：

- `package.json` devDependency；
- `tsconfig.json` 与 `vitest.config.ts` 的 `@topos/plugin-work` / `@test-plugin/work` alias；
- `capabilities.test.ts`、`kernel-plugin-wire.test.ts`；
- `prebuilt-team-charter.test.ts`、`prebuilt-expert-persona.test.ts`；
- `subagent-dispatch-confirm-wire.test.ts`、`team-start-next-run.test.ts`；
- `external-plugin-lifecycle-wire.test.ts`；
- `plugin-data-scopes.test.ts` 的官方 id 与官方 slot id。

处置应分两类：跨官方插件行为原样迁到 `@topos/plugin-acceptance`；纯 Host lifecycle/slot 测试改用中性
synthetic id/slot。全部完成后删除 Host 的 Work devDependency、两个 alias 和 lockfile importer，增加 Host
整包 owner 身份门禁。不能为保住测试而把 Work 留成 Host 开发依赖。

### 7. CLI 与 Desktop

- CLI 已无 Work 包 import/alias/dependency，但仍在 `src/report/redact.ts` 按 `work.injected` 解释
  `text/workIds`，测试也直接构造该事件。它是领域 codec 的一部分，不是通用脱敏。删除应与受信 compat
  capsule 提供的诊断/脱敏 schema 同步，或统一降级成不解释 payload 的安全形式；在此之前不能假装 CLI
  已完全归零。
- CLI replay 测试仍用 `work.injected` 验证 Core replay 的“模型可见输入不丢”，应随 compat 验收迁入
  Work/Acceptance。
- Desktop 的命中均为 Git worktree/打包缓存普通词，不存在 Work 插件领域残留；当前可视为干净。

## 二、冻结兼容与可迁侵入的边界

| 项目                                           | 是否冻结                       | 当前处置                                                                                      |
| ---------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------- |
| `<workspace>/work` 磁盘目录                    | 磁盘兼容需保持，但不是 v1 wire | 目录名留 Work owner，Core 字段立即删除                                                        |
| `work.delta` / `work.focus` 名字与 value bytes | 是                             | 名字/字节不改；codec/type/diff/apply 迁 Work，App 改读通用 UI materialization                 |
| `work.injected` 名字与 value bytes             | 是                             | 名字/字节不改；类型/projector/replay/redaction 迁 compat capsule，Core fallback 待 proof 后删 |
| `ReplayEntry.kind = 'work'`                    | 不是必须由 Core 固化           | owner descriptor 已有；待受信 proof 后从 Core 联合/validator/fallback 删除                    |
| 四个 `work_*` 旧 tool id                       | 历史裸记录需兼容               | 新调用已 receipt 化；旧记录待 3.11d tombstone + owner summary materializer                    |
| App `WorkTrees` / task row /活动 reducer/UI    | 否                             | 可迁，但被 4.4/4.6a/4.6b 与跨插件同实体语义阻塞                                               |
| Host 官方 Work 测试与 alias                    | 否                             | 立即迁 Acceptance 或改 synthetic                                                              |
| `WorkspacePaths.work`                          | 否                             | 立即迁出，推荐下一片                                                                          |

## 三、推荐下一片：Work 存储根完全归 owner

这是当前最小且能真正删除平台侵入的独立纵切；不碰冻结 wire，不等待 App surface，也不需要 Host
broker。

### Red

在 Work owner 新增路径所有权测试，先证明：

1. `workRootOf('/workspace') === path.join('/workspace', 'work')`，既有磁盘位置不变；
2. Work/Team/External Agent 的生产源码不再包含 `scope.paths.work`；
3. `WorkspacePaths` 精确形状没有 `work`；
4. Core 整包扫描禁止 `readonly work` / `work: path.join(..., 'work')` 回流；
5. 真实 Work、Team blackboard、External Agent fallback WorkStore 仍写入同一 owner 根。

### Green / Wire

建议文件：

- Work 新增 owner helper（如 `packages/topos-plugin-work/src/path.ts`），导出稳定
  `WORK_DIRECTORY_NAME` 与 `workRootOf(workspaceDir)`；
- 修改 `packages/topos-plugin-work/src/runtime.ts`；
- 修改 `packages/topos-plugin-team/src/runtime.ts`、`src/node/team-control.ts` 及相关注释/测试；
- 修改 `packages/topos-plugin-external-agent/src/service.ts`；
- 修改 Acceptance 与仍未迁走的 Host 测试，统一从 Work owner helper 定位；
- 删除 `packages/topos-core/src/scope/home.ts` 的字段与构造值；
- 更新 `packages/topos-core/test/scope/home.test.ts` 的精确形状断言；
- 增加 `packages/topos-plugin-work/test/package/path-ownership.test.ts`，照 Workflow 已有用例的
  变异方式守住 owner 路径。

### 删除条件

以下条件全部成立才算该片关闭：

- 全仓（排除 spec 历史）`scope.paths.work` 与 `WorkspacePaths.work` 为 0；
- Core `WorkspacePaths` 不再含 `work`，Core 生产/测试不保存目录名；
- Work、Team、External Agent 定向测试与三条真实 Wire 通过；
- 将 `workRootOf()` 临时改成别的目录时，Work 持久化、Team blackboard、External fallback 至少各一条
  Wire 精确变红，恢复后字节一致；
- 既有 `<workspace>/work` 数据无需迁移且仍可读取。

### 风险

Team blackboard 与 External Agent fallback WorkStore 共享 Work 根是现有磁盘事实，也是显式插件依赖；
helper 必须由 Work owner 导出，不能搬到 Core/shared 伪装通用。协调键必须使用同一 canonical root，不能
只改 EventStore 而漏改 `workCoordinatorFor()`。

## 四、后续切片顺序

1. **Host 测试所有权归零**：官方行为迁 Acceptance，generic slot 测试改 synthetic；删 devDependency/
   alias，并新增 Host Work owner 整包门禁。此片不依赖冻结协议。
2. **通用 UI presentation 基础设施**：先完成 4.4 的 `transcript-card` 与 4.6a/4.6b；明确跨插件
   entity replacement/dedup 语义。没有这一层，不应开始搬 App Work reducer。
3. **Work UI owner 化**：Work 声明并构建 transcript surface/descriptor materializer；把 Work 树、任务行、
   焦点、受阻/豁免、活动呈现迁出 App，同时与 Team/Subagent 的一项一卡语义做真实 Wire。
4. **legacy ownership/compat**：完成 2.3a、3.8b、3.11a/b/e，迁出 `work.injected` 类型、Core canonical
   replay、CLI redaction，且保持旧日志字节等价。
5. **实时 Work codec 迁 owner**：producer 改由 Work legacy codec 产生同字节事件，Core 从 known union/
   known type map/export 删除 `work.delta/focus` 与 `work-sync`；App 此时已经不按事件名解释。
6. **旧工具 fallback 删除**：完成 3.11d 与 owner summary receipt 后，删除 App/topos-ui 四工具名分支。
7. **最终三重门禁**：Work 包不可解析时 Core/Host/App 构建；Host 空 catalog 启动；平台产物不含 Work
   领域字节。此时才可把 6.1 与 ledger Work 行标为关闭。

## 五、需要同步修正的账本

- 将 Work 行的计数更新为当前扫描事实，不再沿用 `0/22/0/13/0`；
- 把“Host 工作项 RPC/运行胶水”改为“Host 官方插件测试、alias 与 dev metadata”；
- 显式新增 `WorkspacePaths.work`、CLI `work.injected` redaction、App `WorkTrees`/task/activity state machine、
  `@topos/ui` 四工具 fallback；
- 明确“Core/App 包名为 0”不构成完成证据：它们仍保存 Work 事件名、领域类型、闭集、路径字段、
  reducer、DTO 与文案。
