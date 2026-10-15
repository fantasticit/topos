# External Agent Host 边界下一步诊断

> 日期：2026-10-04
> 分支：`feat/unified-plugin-boundary`
> 范围：只诊断 `@topos/host` 仍持有的 External Agent 运行时边界；不改实现、不更新任务勾选、不提交。
> 代码基线：工作树当前有其他进行中的未提交改动，尤其涉及 `plugin-data-scopes.ts`、
> `plugin-lifecycle.ts`、`node/host-runtime.ts` 与插件作用域排空；本文按当前工作树事实记录，实施者必须先
> 对账这些改动，不能从旧 `HEAD` 猜。

## 1. 结论

当前剩余债的根因不是“Host 还剩几条 import”，而是迁移只完成了**构造所有权**，没有完成
**用例所有权**：

1. `@topos/plugin-external-agent` 的 user lifecycle 已创建和关闭 `ExternalOwnedRuntime`；
2. 但插件随后通过 `ExternalRuntimePlatformPort.publish()` 把一个
   `ExternalHostFacade` 发布回 Host；
3. Host 把 facade 放进 `WeakMap<ToposHost, ExternalHostFacade>`，再由控制 RPC、会话输入、队列、
   团队委派、召唤、展示、回放和审计代码逐项调用；
4. 因此 `external-agent.runtime` 仍由 Host 写死，Host 仍理解 External Agent 的 DTO、状态机、事件名、
   用户文案和 19 个专用 RPC。

`createExternalHostFacade()` 当前暴露 **24 个可调用方法 + 1 个 `ready` Promise**。逐方法对账后是：
**21 个方法有 Host 生产调用者**；`workForTask` 只有 Host 测试里的 **2 个非生产调用点**；`list` 与
`readInbox` 只有 facade 定义、Host 生产和测试均无调用。这个差异不改变结论：facade 的方法逐字对应
单插件的任务仓库、日志、收件箱、差异、合并、交接、续接、队列和成员执行语义，它不是“窄平台
端口”。
这正是 design §7 否决的“把插件领域重新包装成平台接口”。只删除 import 或把类型搬到 node-api 会把
领域 facade 洗进公共包，不会修复边界。

完成判据必须是：

- Host 不再持有或查询 External Agent runtime 实例；
- Host 不再写死 `external-agent.runtime`、`external-agent` capability key、专用 method/event/code；
- Host 只执行通用贡献和通用平台端口；
- External Agent 的 runtime、控制、输入接管、队列、展示、审计和恢复由一次插件 activation 闭包拥有；
- `packages/topos-host` 的生产、测试、配置和 metadata 对 `@topos/plugin-external-agent` 归零；
- 删除该插件包后 Host 仍能 typecheck/build，并可用空 catalog 启动。

## 2. 已核实的静态事实

### 2.1 直接依赖面

当前 `packages/topos-host/src` 有 **20 个真正 import** `@topos/plugin-external-agent` 的生产文件，另有
`pending-compaction.ts` 的一处注释字节命中；整棵 Host 测试树有 **27 个真正 import 文件 + 2 个仅字节
命中文件**。两个非 import 命中分别是 `test/package/dependency-audit.test.ts` 的依赖名单，以及
`test/agent-delegate.test.ts` 的注释；不能把它们算成 import，也不能因其非 import 就从最终领域字节扫描
豁免。
此外：

- `packages/topos-host/package.json` 仍有生产依赖；
- `packages/topos-host/vitest.config.ts` 仍有根入口与 `/node` 两条源码 alias；
- `packages/topos-desktop/test/sidecar-bundle.test.ts` 仍按具体包路径加载其 Node 入口；这是 desktop
  后续归零债，不应靠 Host 迁移顺手掩盖。

Host 生产 import 文件按责任分组如下：

| 责任               | 文件                                                                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| runtime/facade     | `external-agent-runtime.ts`、`external-agent-wiring.ts`                                                                                                                                             |
| 控制与队列         | `external-agent-rpc.ts`、`external-agent-queue.ts`                                                                                                                                                  |
| 会话绑定与输入接管 | `external-agent-scope.ts`、`external-agent-session.ts`、`external-conversation-input.ts`、`external-conversation.ts`、`input-idempotency.ts`、`host.ts`                                             |
| 展示、资源、回放   | `external-file-scope.ts`、`external-file-versions.ts`、`external-output-files.ts`、`external-presentation.ts`、`history-replay.ts`、`presentation-recovery.ts`、`pending-compaction.ts`（注释命中） |
| 审批、团队与召唤   | `external-handoff-approval.ts`、`member-external-delegate.ts`、`run-wiring-team.ts`、`summon-external-runtime.ts`                                                                                   |
| 会话列表           | `session-list.ts`                                                                                                                                                                                   |

上表还没有覆盖不 import 插件包、但保存领域字节的 Host 文件，例如 `types.ts`、`run-queue.ts`、
`session-submit-rpc.ts` 与 `control.ts`。所以“import 归零”只能当第一道门，不能当完成判据。

### 2.2 精确构造与反向发布链

```text
Host plugin-data-scopes.ts
  openUser(platform = {
    'external-agent.runtime': externalRuntimePlatformPort(host)
  })
      │
      ▼
plugin-external-agent/plugin-lifecycle.ts
  openUser(context)
    capability<ExternalRuntimePlatformPort>('external-agent.runtime')
    → port.open()
    → createExternalOwnedRuntime(options)
    → createExternalHostFacade(runtime)
    → port.publish(facade)
      │
      ▼
Host external-agent-runtime.ts
  WeakMap<ToposHost, ExternalHostFacade>
    externalRuntimeFor()/externalRuntimeIfOpen()
      │
      ├─ external-agent-rpc.ts
      ├─ external-agent-queue.ts
      ├─ external-agent-session.ts
      ├─ external-conversation-input.ts
      ├─ external-conversation.ts
      ├─ external-agent-wiring.ts
      ├─ run-wiring-team.ts
      ├─ session-list.ts
      └─ summon-external-runtime.ts
```

这条链证明了单一根因：**插件生命周期拥有 runtime 的关闭权，Host 仍拥有 runtime 的全部业务调用权。**
`ExternalRuntimePlatformPort` 同时双向传输“Host 原始适配项”和“插件业务 facade”，因此平台能力键也只能
以具体插件命名。只把字符串改成 `topos.platform.external-runtime` 仍然是同一问题。

### 2.3 facade 的业务面

`packages/topos-plugin-external-agent/src/node/host-runtime.ts:createExternalHostFacade` 暴露：

- 档案/可用性：`list`、`check`；
- 监控/任务仓库：`readMonitor`、`listTasks`、`getTask`、`patchTask`；
- 日志/事件/收件箱：`readTaskInput`、`readTaskLog`、`appendTaskEvent`、`readInbox`；
- 工作与生命周期：`workForTask`、`cancelTask`、`waitTask`、`useWorkStore`；
- Git/交付：`diffTask`、`mergeTask`、`setHandoffsPaused`、`resumePending`、`readConversation`；
- 会话与提交：`openSession`、`submit`、`submitConversation`；
- 横向适配：`memberTaskRunner`；
- 队列：`changeQueue`；
- 就绪：`ready`。

这里没有一项是“零插件时平台仍完整成立”的 Host 原语。生产树实际消费其中 21 个方法；
`workForTask` 的 2 个调用点都在测试，`list`/`readInbox` 则是完全无调用的 facade 残留。删除三者应有
单独 Red，而不是把“24”误写成 24 个生产依赖。正确方向不是把这 25 格挪进
`@topos/plugin-node-api`，而是让插件把它们留在 activation 闭包内，只通过少量通用贡献触达 Host。

## 3. 当前调用图

### 3.1 控制面

```text
control.ts ROUTES
  EXTERNAL_AGENT_METHODS（19 个专用方法）
    → handleExternalAgent()
      ├─ 直接读写插件配置/绑定
      ├─ externalRuntimeFor(host)
      ├─ facade 的任务、日志、差异、合并、取消、续接、监控
      └─ monitorSnapshot() 再拼 Host 会话标题

control.ts handle()
  → externalQueueControl()
    → readExternalBinding()
    → facade.changeQueue()
```

应迁所有者：

- 19 个方法名、参数校验、返回 DTO、错误语义全部归 external-agent `control` contribution；
- App/CLI 只能通过通用 `plugin.call` 取得声明过的 control handle；
- 监控订阅应是插件声明的 control topic，不得保留 `AgentEnvelope.type = 'external-monitor'`；
- Host 只校验 contribution handle、插件状态、generation、scope 和权限。

### 3.2 会话创建、输入与停止

```text
control.ts session.create
  → externalSelectionOf(params.engine)
  → ToposHost.createSession(engine)
  → configureExternalSession()
    → 校验 capability/profile/project
    → bindExternalSession()
    → append topos.external-agent.binding

input-idempotency.ts submitUserInput()
  → parseAgentAddress() / readExternalBinding()
  → 决定是否走宿主 dispatch

ToposHost.dispatchInput()
  → routeExternalUserInput()
    ├─ routeExternalInput()（固定 engine）
    └─ routeConversationInput()（@ 直接提及）
       → Host 自建 AbortController/任务表/帧账本/收场状态机
       → facade.submit()/submitConversation()/cancelTask()/waitTask()
```

应迁所有者：地址解析、绑定、提交互斥、任务表、停止竞态、交接续接和失败码都属于插件。Host 只应有
一个按优先级调用的通用 `session-input` contribution 管线；插件返回 `unhandled` 或取得一次绑定当前
session/generation 的输入 lease。事实写入走 3.8a/3.8b，队列/请求/状态只复用各自既有的 scope-bound
机制，不引入 effect 大包。Host 不得把 `externalInputSnapshot`、`externalProject` 塞进自己的
`QueuedInput`。

### 3.3 运行与跨插件接线

```text
run-wiring.ts
  → withExternalAgent()
    → capability key 'external-agent'
    → facade + ExternalAgentHostRunPort 写入 AgentConfig.extensions
  → readyExternalWorkRuntime()
    → workStoreFor()
    → facade.useWorkStore()

run-wiring-team.ts
  → facade.memberTaskRunner()
  → member-external-delegate.ts
    → 把 plugin-team 的成员 DTO 适配成 ExternalTask

plugin-external-agent/plugin.ts
  → agent extension
  → consumed WORK_EXECUTOR_SLOT contribution
```

应迁所有者：

- run 配置由 external-agent 自己的 `run`/`agent` contribution 物化，Host 不写
  `EXTERNAL_AGENT_NAMESPACE` 或 prompt flag；
- work store 只经 `WORK_EXECUTOR_SLOT` 的通用 lease 取得，生命周期由 run scope 回收；
- 团队委派不得继续经过 Host 的双插件 adapter，但**不能**把成员项直接改成 external 的
  `WorkExecutor` 项，也不能声称“团队只走现有 `WorkExecutor`”就结束。`topos-team-external-convergence`
  D1--D5（含 D4 补裁）是硬约束：团队成员执行体仍是外层 owner，只把“跑 CLI”这一段委托给由 work
  所有者定义的执行服务槽；若现有 `WORK_EXECUTOR_SLOT` 不能表达下面的嵌套执行生命周期，就由
  `@topos/plugin-work` 扩展一个 owner-neutral 的 delegated-execution service contract，而不是在 Host
  或 node-api 暴露 External Agent facade。

委托信封与回收必须逐格对账，缺一格都不能删 `member-external-delegate.ts`：

| 语义              | 迁移后唯一 owner / 必须保持的行为                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| profile           | team 成员档案解析仍在成员执行体；只把解析后的不透明 execution profile/runner key 交给 work 槽，不把 Agent DTO 放平台 |
| access            | 成员配置的授权档位、附加目录和工作目录原样进入委托；不得退化为 always-allow                                          |
| delivery / origin | 委托任务保持 conversation delivery，并标为 member origin；不得进入派活方 inbox，也不得被父会话 external tool 取消    |
| progress          | external runner 的增量进度/usage/log/file frame 通过委托句柄回到同一个成员 progress sink，不复制 provider parser     |
| result            | 结论取 `settled.result` 的同一份结果字节，不读会被 drain 的 inbox，不从 `ExternalTurnSummary.text` 猜回复            |
| wait / cancel     | dispatch 后必须 wait；`ticket.signal` 传播到委托句柄 cancel，最终仍由 external owner 掐唯一进程树                    |
| 黑板              | `postToBoard` 仍由 team 成员执行体调用；external runner 不认识团队黑板                                               |
| 唤醒              | `memberAwareClaim` 的名册票据仍由 team 持有并唤醒团长                                                                |
| 终态对账          | 先收 external settled/result，再由 `ticket.settle` → `settleMember` 落成员工作项终态；两个终态不得互相冒充           |

这不是取代 D1--D5，而是把 D2 的具体 `manager.dispatch + manager.wait` 从 Host 直调改为 work-owned service slot：
D1 的外层成员执行体、D3 的预授权来源、D4 修正后的 result blob、D5 的单一取消链全部保留。D6 的
`origin: 'member'` 收窄和 D7 的失败文案分工也作为回归项保留。只有一处被明确替代：Host 不再直接持有
`manager`；槽的 dispatch/wait/cancel 句柄承担相同传输语义。

这也符合仓库当前明确的横向依赖图：external-agent 只应依赖 work，不应新增 external-agent→team 或
external-agent→artifact 的静态包依赖。

### 3.4 队列与 Host wire DTO

Host 当前保存两套队列并择一输出：

```text
external-agent-queue.ts WeakMap<ToposHost, Map<sessionId, ExternalQueuedItem[]>>
  → ToposHost.emitQueue()
      externalQueueOf(...) ?? sessions.queueOf(...)
```

同时 `types.ts`/相关 wire 泄漏以下插件字段：

- `HostSession.hasExternalTasks`；
- `HostSession.engine.{agent,project}`；
- `QueuedInput.externalInputSnapshot`；
- `QueuedInput.externalProject`；
- `QueuedItem.externalProject`；
- `AgentEnvelope.type = 'external-monitor'`。

应迁所有者：插件队列状态、reducer 与六种动作全部留在 external-agent 私有闭包；读取/动作走既有
`control` + `plugin.call`，变化通知走既有 `plugin.subscribe`。Host 不保存通用队列镜像，不签发 queue
owner/opaque handle，也不新增 queue contribution。插件专属编辑器、项目选择和 monitor UI 由隔离
surface 订阅插件自己的 snapshot；`HostSession` 的可见信息通过现有 `session-projection` contribution
投影闭合展示字段，不得再加 `engine` 或 `hasExternalTasks` 同义字段。若将来确实需要新队列形状，必须
先重新完成“零插件平台职责或两个真实生产消费者”的非插件性准入；本迁移默认不新增。

### 3.5 展示、资源和回放

```text
runtime notify/observe/result
  → Host createExternalPresentation()
    → plugin createExternalPresentation() 解释 TaskEvent
    → Host presentationIo()
       ├─ 把 topos.external-agent.frame append 到 SessionLog
       ├─ publishExternalFile()/restoreExternalFileVersions()
       ├─ 直接调用 plugin-artifact library/event
       └─ emitConversationFrame()

history-replay.ts / presentation-recovery.ts
  → 直接 import projectConversationReplay
  → replayEvents({ projectExtension })
```

这是“模型可见即已记录”与所有权边界的双重风险：事件解释在插件，落盘包裹与实时广播在 Host，历史
回放又直接调用当前插件 projector。插件停用/卸载后，Host 仍必须 import 它才能重放；这违反冻结事件
应依赖封存 projection/compat receipt 的裁决。

应迁所有者：

- `topos.external-agent.frame`、文件提示 code、文件认领策略、去重闸门和用户文案全部回插件；
- 插件通过 tasks 3.8a/3.8b 已裁决的 extension event 信封与受控 publication gate 写入自有事件；本迁移
  不再发明一层 `PluginSessionEffectAccess` 聚合端口；
- UI presentation 随事件封存为 descriptor/surface-instance/none，Host replay 只读封存结果；
- 旧日志由 external-agent 自有 compat/materializer 追加 receipt，Host 不 import
  `projectConversationReplay`；
- 文件资源不预设一个新的公共 resource 端口。阶段 E 在 Artifact 7.1 完成后，复用它裁决的 artifact
  owner slot 或既有 presentation materializer；若 7.1 仍无法表达“进入资料库 + supersede”，应回到
  Artifact change 明确新槽及横向依赖，而不是把未证明的 `PluginResourcePublicationAccess` 塞进平台。

### 3.6 审计

当前两条路径：

- `external-agent-runtime.ts:auditExternalTask()`：插件生成 `externalAuditEvent()`，Host 调
  `security.noteGovernance()`；
- `external-agent-queue.ts:refreshExternalQueue()`：Host 直接写
  `external-agent.queue.refresh`、`resourceKind: external-agent` 与原始错误。

应迁所有者：外部任务 action/resource/target/rawInput 的解释由插件生成；Host 只提供通用、scope-bound
的 `PluginGovernanceAccess.record()`。该端口是平台安全职责，零插件时仍成立；它只接收通用治理信封，
不出现 External Agent 类型或常量。队列刷新失败也由插件记账，Host 不应认识其 action 名。

### 3.7 召唤与会话列表

`summon-external-runtime.ts` 当前同时 import team 与 external-agent，解释运行方式、能力 key、档案、
绑定事务、失败文案和取消；`session-list.ts` 扫全部 ExternalTask 来隐藏派生会话并写
`hasExternalTasks`。这两处都是领域投影，不是组合根职责。

应迁所有者：

- 召唤项与“能否路由”的判断由插件声明的 summon/session-input contribution 对账；
- 会话展示只经 `session-projection`；需要隐藏派生会话时由闭合 projection 字段表达，而不是 Host 猜
  task delivery 和 session key；
- 停用/缺配置错误由插件 control/input contribution 返回结构化错误，Host 只透传稳定平台错误壳。

## 4. 建议的通用端口与贡献形状

下面是**最小职责形状**，不是要求照抄名字。实施时应先在 contract/node-api/runtime 写 Red 测试，再
确定最终命名。关键约束是：不能重新造一个包含 24 个方法的 `PluginRuntimeFacade`。

### 4.1 插件 activation 闭包拥有 runtime

```ts
interface ExternalAgentActivationState {
  start(context: PluginBackgroundServiceContext): Promise<void>;
  runtime(): ExternalOwnedRuntime; // 仅插件包内部可见
  quiesce(): Promise<void>;
  close(): Promise<void>;
}
```

同一次 `activate()` 创建唯一惰性 state；`background-service` 负责提供通用平台上下文并启动/停止，
`lifecycle` 只用 scope id 调插件内部 `closeWorkspace/closeSession`，control/run/input/work-executor 都闭包
引用 state。任何 runtime/facade 类型都不导出给 Host。

### 4.2 公共原语准入表

不能因为 External Agent 需要某个回调，就把它提升成平台 API。逐项按“零插件平台职责，或至少两个真实
生产消费者”验收如下：

| 候选原语         | 零插件职责 / 两个真实消费者证据                                                                                                                                | 裁决                                                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| session-input    | **零插件职责成立**：即使 catalog 为空，`ToposHost.dispatchInput`、输入幂等和普通 run queue 仍必须决定本次输入由谁取得、是否排队/取消，并把无人认领输入交主模型 | 可新增“输入所有权仲裁” contribution；空列表是平台正常路径，接口只表达 claim/unhandled，不携带插件副作用大包               |
| session-effect   | **不成立**：当前所谓 effect union 的 append/status/queue/request/topic 并无两个共同消费同一语义的生产插件；把五种能力捆成一个端口只是 facade 改名              | 删除候选端口；事件写入复用 tasks 3.8a/3.8b，队列留插件私有并走既有 control + `plugin.subscribe`，其他缺口逐项再做准入证明 |
| governance       | **零插件职责成立**：空 catalog 下普通会话执行、沙箱/审批和组合根安全记录仍须进入 `host-security`；这不是插件业务语义                                           | 只保留 scope-bound 的窄 `record(generic envelope)` 端口，复用现有 `security.noteGovernance` backend                       |
| resource publish | **不成立**：当前“资料库 + supersede”只有 External Agent 文件路径通过 Artifact 适配这一名真实消费者；展示附件与资料库资源不是同一生命周期                       | 不进公共 API；Artifact 7.1 先裁决 artifact-owned slot，纯展示部分复用 4.6b presentation materializer                      |

因此阶段 A 只允许落两项：session-input 仲裁与窄 governance access。`session-effect` 和 resource publication
从本计划删除；不能先用“owner-neutral”命名占坑，再把所有者问题推迟。

### 4.3 session-input：平台只拥有仲裁

```ts
interface PluginSessionInputContribution {
  readonly order: number;
  submit(
    context: PluginSessionInputContext,
    input: PluginSessionInput,
  ): Promise<{ readonly handled: false } | PluginHandledInput>;
}

interface PluginSessionInputContext {
  readonly session: { readonly sessionId: string; readonly workspaceId: string };
  readonly signal: AbortSignal;
  readonly approvals: PluginApprovalAccess;
  readonly governance: PluginGovernanceAccess;
}
```

通用 runtime 负责声明/注册对账、优先级、最多一个 owner、generation/epoch、取消和错误隔离。External
Agent 自己解析 `@`、读取绑定、准备引用并异步驱动任务。`PluginSessionInput` 只含平台本来就有的输入
事实；不含 `externalProject` 或 `externalInputSnapshot`。`handled` 只转移本次输入的所有权，不自动授予
EventStore、队列、状态或 UI 写权；这些能力必须走各自已有的 scope-bound 机制。多 owner fail-closed，
generation/epoch 过期后 claim 失效。

### 4.4 governance：复用平台安全 backend

```ts
interface PluginGovernanceAccess {
  record(event: PluginGovernanceRecord): Promise<void>;
}
```

该端口不是新存储，也不定义插件 action；只把 manifest identity、scope、通用 action/resource/target 与
raw input 送入组合根已有的 `security.noteGovernance`。ExternalTask、provider、artifact DTO、工具名和
`external-agent.queue.refresh` 都留在插件生成侧。过期 generation/scope 必须拒绝。

### 4.5 复用现有贡献，不再发明旁路

| 现有需求               | 应用现有形状                                                              |
| ---------------------- | ------------------------------------------------------------------------- |
| 19 个管理/任务操作     | `control` contribution + 通用 `plugin.call`                               |
| 配置页和任务页         | manifest `management/runtime surface` + 隔离 bridge                       |
| 运行工具与提示词       | 已有 tool/prompt/agent/run contribution                                   |
| 会话标题/图标/可见性   | 已有 `session-projection`，必要时扩展闭合平台字段                         |
| 外部任务作为工作执行者 | work-owned 槽；不足部分扩展该 owner 的 delegated-execution contract       |
| 工作区/会话清理        | 已有四层 `lifecycle` contribution                                         |
| 长活子进程             | 已有 node-api `PluginProcessAccess`；Host 只提供 identity-neutral backend |
| 事实与模型投影         | tasks 3.8a/3.8b 的 owned event + publication gate                         |
| 历史展示               | task 3.11a compat receipt + task 4.6b 持久 UI presentation                |
| 资料库资源             | Artifact 7.1 裁决的 owner slot；本计划不新增公共 resource port            |

`external-agent.runtime` 不需要被“通用化改名”；当 control/input/run/work/presentation 都成为贡献后，它应
连同 `ExternalRuntimePlatformPort`、`ExternalHostFacade` 和 Host WeakMap 一起物理删除。

## 5. 分阶段 Red → Green → Refactor → Wire

每阶段都先迁行为证据，再删 Host 旧实现。不要把所有 Host 文件一次搬走；那样失败时无法判定是协议、
生命周期还是展示回归。

### 阶段 A：只建立可独立转绿的公共 API 门禁

**Red**

1. 四个公共 API 包针对新增 shape 的源码、测试、声明与 metadata 不得出现任何正式插件包名、id、事件名、
   control 名或 DTO 字节；fixture 只用 synthetic identity。
2. synthetic 插件可声明并注册 session-input/governance/lifecycle；通用 registry/Host 路由不得按 synthetic
   plugin id 分支。
3. 注册声明不对账必须拒绝；generation/epoch 过期后调用必须抛 `SCOPE_EXPIRED`；disposer 必须撤销同一
   generation 的 handler，且不得撤掉重启后的新 generation。

**Green / Refactor**

- 在 `plugin-contract`/`plugin-node-api`/`plugin-runtime` 只加经 §4.2 准入的 input/governance 最小 shape 与
  声明/注册对账；不得顺手加入 effect/resource union；
- 本阶段新增的通用 registry/路由代码只依赖平台固有端口，不 import synthetic 或正式插件；既有 Host
  External Agent import 留待 B--F 逐步删除，不能混入 A 的 Green 判据；synthetic identity 只存在于
  acceptance fixture；
- capability key 若存在，只能由 node-api 定义为 `topos.platform.*`，不得由消费插件定义。

**Wire**

- synthetic 插件通过真实 catalog、真实 Host `submit`、真实 session close 跑通注册、epoch 与 disposer；
- 空 catalog 启动仍通过。

**变异**

- 去掉 manifest 声明：注册被拒；
- 去掉 epoch guard：迟到调用用例红；
- Host 按 synthetic plugin id 分支：synthetic 无 id 分支门禁红；
- disposer 不撤销 input handler：禁用后再次提交仍被接管的用例红。

阶段 A **不运行也不声称** Host 对 External Agent 的最终零身份扫描；此时旧 facade/RPC/DTO 尚未迁完，
那条扫描不可能独立 Green。正式插件字节、Host import/metadata 和领域状态机归零统一留到阶段 F。

### 阶段 B：runtime 闭包与 run/work 接线回插件

**Red**

- 插件包行为用例要求一次 activation 只建一个 runtime；workspace/session/run 逆序关闭；禁用后不接新任务；
- acceptance 用真实 External Agent catalog 证明 tools/prompt/work executor 进入与撤销；Host 测试不 import
  runtime facade。
- team/external 纵切先冻结 D1--D7：profile、access、conversation delivery/member origin、增量 progress、
  `settled.result`、wait/cancel、黑板、团长唤醒与双层终态逐格可观测；任一格缺失时本阶段保持 Red。

**Green / Refactor**

- 把 `createExternalOwnedRuntime` 的平台适配改为通用 background/lifecycle context；
- run contribution 自己取得 run/session/work slot，删除 `ExternalAgentHostRunPort`、Host
  `external-agent-wiring.ts` 与 `useWorkStore` 反向调用；
- team 的 `topos.team.member` 执行体继续拥有成员项。它经 work-owned delegated-execution service 取得
  external runner 的 dispatch/wait/cancel 句柄；External Agent 提供该服务，Host 只连接通用 slot；
- 删除 Host `member-external-delegate.ts` 和 `run-wiring-team.ts` 对 facade 的调用，但不得删除/绕过 team
  内部的 `postToBoard`、`memberAwareClaim`、`ticket.settle` 与 `settleMember`。

**Wire**

- 真实 Host 运行一条直接 External Agent 任务和一条团队成员任务；后者证明 profile/access 原样、
  delivery=conversation、origin=member、进度帧可见、结果取 settled blob、ticket.signal 唯一取消进程、
  结论上黑板、团长被唤醒且 external/member 两层终态一致；
- run 结束只释放 run lease，后台任务按其声明的 session/workspace 生命周期继续或终止。

**变异**

- 切断 work slot contribution：两条真实纵切至少各红一条；
- 把 member assignee 直接改成 external extension：黑板/名册/成员终态纵切红；
- 把授权回调改成恒 true、结果改读 inbox、丢掉 member origin、断开 progress、取消不传 signal：五个独立
  变异各至少杀死一条 D1--D7 纵切；
- 让每个 control 调用重新创建 runtime：单实例/恢复用例红；
- 交换 close 顺序：在途任务/进程作用域回收用例红。

### 阶段 C：控制、队列和订阅迁入插件

**Red**

- 插件 control 用例冻结当前 19 个方法的成功、非法参数、未激活、任务归属、运行中禁止 diff/merge；
- 通用 Host 只用 synthetic `control` 与 `plugin.subscribe` 验证既有路由、声明对账、generation 撤销和订阅
  清理，不注册 synthetic queue owner、queue handle 或新 queue contribution；
- App/CLI 后续调用只走 manifest 已声明的 `plugin.call` 和 `plugin.subscribe`，旧专用 RPC 暂时保持红测
  存在。

**Green / Refactor**

- 把 `external-agent-rpc.ts`、`external-agent-queue.ts` 的解析、DTO、文案和刷新审计移入插件；
- 队列 Map、六动作 reducer、monitor cursor/snapshot 全部收进插件 activation 私有状态；读取与动作由已有
  control 返回，变化只通过已有 `plugin.subscribe` 推送 snapshot/invalidation；
- 不增加 queue owner、opaque queue handle、queue effect 或 queue contribution。若实现中发现既有
  control/subscription 无法承载，先停下并按 §4.2 做非插件性准入；优先修正插件私有协议，而不是扩平台；
- Host `control.ts` 删除 `EXTERNAL_AGENT_METHODS` 与 `externalQueueControl` 旁路。

**Wire**

- 从真实 catalog `plugin.call` 执行 list/check/tasks/cancel/diff/merge；
- 隔离 surface 通过 `plugin.call` 取得队列快照、通过 `plugin.subscribe` 收到变化；禁用后旧订阅停止，
  重新启用建立新 generation 订阅，插件私有队列状态按已声明生命周期恢复或清理。

**变异**

- 恢复一个 `external-agent.*` Host ROUTE：边界门禁红；
- 让 `plugin.call` 绕过 manifest control 声明，或让旧 generation subscription 在重启后继续推送：既有
  control/subscription 门禁分别红；
- 把队列 Map/reducer 搬进 Host 或公共 API：阶段 F 的状态机复制/领域闭包扫描红；
- 删除 monitor generation 校验：迟到通知用例红。

### 阶段 D：会话输入、绑定、召唤与 Host DTO 清零

**Red**

- 插件包冻结固定 engine、`@` 指令、并发切换锁、重复 inputId、取消、排队、恢复和失败路径；
- 通用 session-input 管线验证零/一/多 owner，多个 owner 必须 fail-closed；
- `session.list` 只从 projection 得到闭合展示数据。

**Green / Refactor**

- 迁出 `external-agent-session.ts`、`external-conversation*.ts`、`external-agent-scope.ts`、
  `external-input-references.ts` 与召唤绑定逻辑；
- `input-idempotency.ts`/`host.ts` 只调用通用 session-input pipeline；
- 删除 `HostSession.engine/hasExternalTasks`、`QueuedInput.external*`、`QueuedItem.externalProject`、
  `external-monitor`；需要的插件信息由 surface/control/projection 取得。

**Wire**

- 真 Host：普通输入无人认领时走主模型；绑定会话与 `@` 输入由插件接管；插件停用时明确失败且绝不
  静默退回主模型；取消召唤终止在途进程；session close 回收该 session 任务。

**变异**

- `handled` 改成恒 false：绑定会话不得落入主模型；
- 移除切换锁：并发召唤/提交测试红；
- 重新加入 `externalProject` wire 字段：领域字节门禁红。

### 阶段 E：展示、资源、审计与历史回放迁移

**硬前置与 DAG**

阶段 E 不得与通用 materialization/Artifact 迁移抢跑。以下五项全部完成才可进入 E：tasks **3.8a、
3.8b、3.11a、4.6b** 与 **Artifact 7.1**。已知依赖关系是：

```text
3.8a（事件内嵌完整 modelProjection）
  └─→ 3.8b（两阶段写入 + publication gate）
        ├─→ 3.11a（旧事件 compat.entry + projection receipt）
        └─→ 4.6b（持久 uiPresentation + presentation.read）
              └─→ 7.1（Artifact owner slot/展示与资料库边界完成）

{3.11a, 7.1} ─→ 阶段 E
```

这张图把 7.1 作为资源所有权的硬闸，不预断言一个公共 resource port；若 Artifact 7.1 最终裁决不同依赖
方向，先更新该 change 的正式 DAG，再改本文，不能由阶段 E 自行发明替代接口。

**Red**

- 插件所有者测试冻结：实时帧、文件范围、16 MiB 上限、失败去重、supersede、恢复、成员帧、终态；
- 通用 event publication 测试证明 append + model/UI materialization 全成功前不 live publish；
- 插件禁用/不可解析时，历史仍从封存 presentation/compat receipt 重放。

**Green / Refactor**

- 迁出所有 `external-file-*`、`external-presentation.ts` 和 `external-handoff-approval.ts`；
- 外部 action/resource/错误码由插件构造，经通用 governance 端口落盘；
- Host replay 删除 `projectConversationReplay` import，只走通用 materialization；
- 资源发布走 Artifact 7.1 已落地的 owner slot；纯展示走 4.6b materializer，不保留 Host 对
  external-agent/artifact 的双插件适配。

**Wire**

- 真任务产生实时帧与资源，重启后历史字节等价；禁用插件后仍可看已封存历史但不能执行新操作；
- 文件越界/过大不会泄露绝对路径，且失败原因的去重/重置行为保持。

**变异**

- 先 live emit 后 append：publication gate 用例红；
- 删除 `uiPresentation`/compat receipt：离线回放红；
- 把 audit action 改成 Host 常量：所有权扫描红；
- 删除 resource scope 检查：越界文件用例红。

### 阶段 F：物理删除与零侵入 Wire

**Red/Green**

- 删除 `external-agent-runtime.ts`、facade/port 导出、`external-agent.runtime` 与全部 Host `external-*`
  领域实现；
- 删除 Host dependency、Vitest alias、领域测试夹具；行为测试迁入插件或 acceptance；
- 此时才启用最终 Host 零身份扫描：生产、测试、配置和 metadata 均无正式包 import/id/event/control/code/
  DTO/注释字节；A 阶段不得提前用这条未可能转绿的扫描充当完成证据；
- 更新 migration ledger 的计数与删除证据，但在全套验证前不把 7.11 勾成完成。

**Wire**

- Host 使用真实发行 catalog 跑 External Agent；随后让该包不可解析，Host typecheck/build/空 catalog 启动
  仍通过；
- 平台五包扫描为 `0/0/0/0/0` 后才关闭该行。

**变异**

- 向 Host 加回 type-only import、包 id、事件名、错误码、复制 DTO、注释领域字节，每种至少一条扫描红；
- 把 queue、session-input、presentation 三套 reducer **连同状态机分支**各复制一份并只改成中性名称，
  三次变异必须分别被所有权门禁杀死；门禁不能只匹配 `external-agent` 字面量；
- 对 `@topos/plugin-{contract,runtime,node-api,ui-api}` 四个公共 API 包，以及平台生产代码/类型/构建/
  metadata/发行 staging 可达的 manifest-free workspace 依赖闭包，运行同一份 manifest 派生领域扫描；
- 从发行 catalog 漏掉插件入口，打包验证红；
- 变异后按 `diff + shasum` 逐字节还原。

## 6. 文件迁移与冲突图

### 6.1 目标所有权

| 当前 Host 文件/符号                                                 | 目标                                                           |
| ------------------------------------------------------------------- | -------------------------------------------------------------- |
| `external-agent-runtime.ts` 的 WeakMap/facade/port                  | 删除；runtime 留在 external-agent activation 闭包              |
| `external-agent-wiring.ts`                                          | 插件 `run`/agent/work-slot contribution                        |
| `external-agent-rpc.ts`                                             | 插件 control + topic；Host 通用 `plugin.call/subscribe`        |
| `external-agent-queue.ts`                                           | 插件私有 queue/reducer；既有 control + `plugin.subscribe`      |
| `external-agent-session.ts`、`external-conversation*.ts`            | 插件 session-input contribution + 内部 runtime state           |
| `external-agent-scope.ts`                                           | 插件自有配置/数据命名空间；平台仅传 scope identity             |
| `external-file-*`、`external-presentation.ts`                       | 插件 presentation；4.6b materializer + Artifact 7.1 owner slot |
| `external-handoff-approval.ts`                                      | 插件调用通用 approval access                                   |
| `member-external-delegate.ts`                                       | Host 文件删除；team 外层执行体 + work-owned delegated service  |
| `summon-external-runtime.ts`                                        | 插件召唤目录/输入 owner/控制面；Host 通用 summon 流程          |
| `history-replay.ts`、`presentation-recovery.ts` 的 projector import | 通用持久 materialization replay                                |
| `types.ts` 的 external 字段与 envelope                              | 删除或换成 contract 定义的闭合通用 descriptor/handle           |

### 6.2 不可并行编辑热点

```text
plugin-node-api/src/index.ts
  ├─ 阶段 A：经准入的 input/governance 窄端口
  ├─ 阶段 B：background/lifecycle context
  └─ 阶段 E：只消费 3.8/4.6b/7.1 已落地契约，不新造 effect/resource union

plugin-runtime/src/{activation,data-scopes,agent-contributions,index}.ts
  ├─ 阶段 A：新 contribution kind 与 scope guard
  ├─ 阶段 B：生命周期/排空
  └─ 阶段 D：session-input 仲裁

plugin-work/src/{executors,dispatch,settle}.ts
  └─ 阶段 B：delegated-execution dispatch/wait/cancel/result/progress 契约（若既有槽不足）

plugin-team/src/{member,member-claim,work-executor,runtime}.ts
  └─ 阶段 B：保留 profile/access、黑板、名册唤醒与成员终态的外层执行体

topos-host/src/plugin-data-scopes.ts   ← 当前已有未提交改动
  ├─ 阶段 A：通用 capability bag
  ├─ 阶段 B：scope 生命周期
  └─ 阶段 F：删 external-agent.runtime

plugin-external-agent/src/{plugin,plugin-lifecycle}.ts
  ├─ 阶段 B：activation closure
  ├─ 阶段 C：control/topic
  ├─ 阶段 D：session-input/projection
  └─ 阶段 E：presentation/audit

plugin-artifact/src/register.ts
  └─ task 7.1：先确定 artifact-owned resource/supersede slot；阶段 E 只消费已完成契约

topos-host/src/{host,control,types}.ts
  ├─ 阶段 C：删专用 control/monitor
  ├─ 阶段 D：删 input/DTO
  └─ 阶段 F：最终归零
```

这些文件不能分给并行实现者同时落笔。可并行的只有所有者包内彼此不重叠的行为测试迁移，例如
control 行为、文件展示行为、输入路由行为；公共 contract/runtime 和 Host 三个热点必须串行合并。

### 6.3 当前工作树冲突警报

本次诊断时以下相关文件已有他人未提交改动：

- `packages/topos-host/src/plugin-data-scopes.ts` 及对应测试；
- `packages/topos-host/test/external-agent-queue.test.ts`；
- `packages/topos-host/test/external-runtime-cleanup.test.ts`；
- `packages/topos-plugin-external-agent/src/node/host-runtime.ts`；
- `packages/topos-plugin-external-agent/src/plugin-lifecycle.ts`；
- `packages/topos-plugin-external-agent/src/runtime-lifecycle.ts`、`task-lifecycle.ts`、`task-manager.ts`；
- `packages/topos-plugin-runtime` 的 scope/activation 相关实现与测试。

这些改动正在建立 quiesce、run scope 跟踪和异步关闭语义，是后续迁移的前置事实，不应被重写或回退。
实施阶段首先以它们最终落地后的 API 重新对账本文，不要复制本文看到的临时 diff。

## 7. 每阶段验证命令建议

按风险递增，具体文件名随最终落点调整：

```bash
# 公共契约与作用域
pnpm --filter @topos/plugin-node-api typecheck
pnpm --filter @topos/plugin-runtime test
pnpm --filter @topos/plugin-runtime typecheck

# 所有者行为
pnpm --filter @topos/plugin-external-agent test
pnpm --filter @topos/plugin-external-agent typecheck
pnpm --filter @topos/plugin-external-agent lint

# 真 Host 接线与边界
pnpm --filter @topos/plugin-acceptance test
pnpm --filter @topos/host test
pnpm --filter @topos/host typecheck
pnpm --filter @topos/host lint

# 静态归零（最终阶段）
rg -n "@topos/plugin-external-agent|external-agent\\.runtime|external-agent\\.|ExternalAgent|externalProject|externalInputSnapshot|hasExternalTasks" packages/topos-host
```

最后一条期望不是机械“绝对零命中”：通用边界测试里可保留**受控反例 fixture**，但它必须位于独立
acceptance/架构门禁包，不能留在 Host 测试树。最终以 manifest 派生的 AST/领域字节扫描为权威，手写
`rg` 只是对账。

## 8. 不应采取的方案

1. **把 `ExternalHostFacade` 搬到 node-api。** 这会污染公共 API 包，且仍让 Host 调 24 个插件方法。
2. **只把 `external-agent.runtime` 改成中性字符串。** 值仍是单插件 facade，所有权没有变化。
3. **保留 Host thin wrapper/re-export。** design §18.1 明确要求物理迁出，不接受薄壳。
4. **把 External Agent DTO 复制到 Host/App shared。** 归零门禁明确把复制实现与 manifest-free 洗码层视为侵入。
5. **让 External Agent 直接依赖 team，或在 Artifact 7.1 前自行发明 resource port。** 前者破坏横向依赖
   裁决，后者绕过所有者；团队协作走 work-owned delegated service，资源交付等 Artifact owner slot 裁决。
6. **先删 Host 测试以让扫描变绿。** 旧行为证据必须先迁到所有者包或独立 acceptance，再删旧测试。
7. **历史回放继续调用在线插件 projector。** 插件禁用/卸载后会失去可重建性，必须依赖写入时封存与
   compat receipt。

## 9. 根因判断与实施入口

单一根因可以表述为：

> External Agent 的 runtime 已由插件创建，但 Host 仍通过插件反向发布的领域 facade 主持所有业务用例；
> 因此 lifecycle 迁移只改变了对象在哪里 `new`，没有改变谁解释协议和状态机。

最先实施的不是删 `external-agent-runtime.ts`，而是阶段 A 中**通过准入**的 session-input 仲裁与
governance access，以及 synthetic Wire。effect 复用 3.8a/3.8b，resource 等 Artifact 7.1，不得用一层
新公共 facade 抢跑。承接面跑通后，阶段 B 先完整保持 D1--D7，再按 C→D 推进；只有 3.8a、3.8b、
3.11a、4.6b、7.1 全部越过硬闸才能进入 E，最后 F 做物理删除和四 API/manifest-free 闭包归零。
