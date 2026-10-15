# P1：四层 activation/materialization 与 Work executor 槽诊断

> 诊断基线：`feat/unified-plugin-boundary`，工作树包含 PR #234 尚未提交的 Work executor slot
> 试作。本文件只做根因定位与实施交接，不修改生产代码，也不把当前试作判为完成。

## 1. 结论

Host/CLI 目前无法真正由插件目录切换 Work executor，根因不是“少注册一个 executor”，而是统一插件
运行时只实现了**进程级声明注册**，没有实现设计已经裁决的：

```text
plugin generation
  └─ user
      └─ workspace
          └─ session
              └─ run
```

的 activation/materialization context。现有代码把后四层的工作外包给 Host/CLI 临时拼装，形成三条
互相加强的旁路：

1. `@topos/plugin-runtime` 的 registry 保存进程级 `{plugin, kind, id, value}`，`scope` 只是一段没有
   参与调用的描述；
2. Host/CLI 在每轮运行前直接拼 `AgentConfig.extensions`，把具体插件 runtime、池子和 executor registry
   塞进去；
3. `@topos/plugin-work` 只有在 `WorkConfig.executors` 缺席时才读 extension slot，因此生产 Host 永远
   走显式 registry，CLI 的 external-agent 路径又会临时造 registry 并写回同一个字段。

所以当前 Work slot 的测试最多证明“把一个合成 provider 直接塞进 registry 后，Work 能调用它”，不能
证明 bundled/installed 插件经发现、清单、激活、作用域物化后能接管 Host/CLI 的真实 executor。继续给
Host 的 registry 包一层 provider 只是把旁路改名，不会改变所有权，也不能让插件停用、generation 更新、
会话关闭和运行关闭具有正确语义。

最小正确修复不是新增 Work 专属平台 API，也不是新增一份 ownership 表，而是补齐一个领域无关的
**作用域物化器**：manifest 是声明真相，process activation 只注册工厂；组合根把自己已经拥有的
user/workspace/session/run 上下文逐层交给 runtime；runtime 按 generation 与依赖拓扑物化、签发带 epoch
的 scope/slot 句柄，并逆序关闭。Work、team、subagent、external-agent 再用这一条通路表达各自资源。

## 2. 已确认的事实链

### 2.1 进程激活有事务，但没有四层物化

- `packages/topos-plugin-runtime/src/activation.ts#activatePlugin` 只调用
  `createScopeEpoch('process', plugin.id)`；`PluginRegistrar.register()` 收到的全部贡献均在这一层登记。
- 同文件 `registration()` 又固定制造 `{ kind: 'process', id: plugin.id, epoch: 0 }`。它没有捕获
  `createScopeEpoch()` 的 handle；`RegistrationHandle.scope` 因而只是展示数据，不是可执行的失效闸。
- `packages/topos-plugin-runtime/src/contribution-registry.ts#createPluginContributionRegistry` 只保存
  `{plugin, kind, id, value}`。`list()` 交出裸 `value`，消费时不校验 generation/scope epoch。
- `packages/topos-plugin-runtime/src/scope.ts#createScopeEpoch` 原语本身能 fail-closed，但生产调用只用它
  阻止 revoke 后继续注册；已经取出的 tool/control/slot/background/value 不受保护。
- `packages/topos-plugin-node-api/src/index.ts#PluginScopeKind` 只有
  `process | workspace | session | run`，连产品骨架中的 `user` 都没有。这里实际存在两层不同概念：
  plugin generation 的 process activation，以及其下的 user → workspace → session → run 数据作用域。
  不能拿 process 冒充 user；一个进程可打开多个 `userId` 的工作区。
- `PluginRegistrar` 只有 `register()`，没有 design §5 的 `onUser/onWorkspace/onSession/onRun`，也没有任何
  scoped factory/materializer 契约。

### 2.2 slot 的 `scope` 当前没有运行语义

- `packages/topos-plugin-runtime/src/extension-slots.ts#materializePluginSlots` 会校验 descriptor 的
  `scope` 字面量，却不接收当前 scope，也不检查引用方向，更不创建/关闭对应作用域资源。
- `createPluginExtensionSlotAccess()` 每次 `consumers(id)` 都重新读进程 registry，返回
  `{pluginId, value}` 裸值。返回值没有 generation、scope identity、epoch guard 或 release。
- provided slot 的 descriptor 与 consumed slot 的 value 都来自进程贡献表；所谓“materialize”实际只是
  join 两张数组，不是生命周期物化。
- `packages/topos-plugin-work/src/plugin.ts` 把 `WORK_EXECUTOR_SLOT` 声明成 `scope: 'workspace'`，但
  `packages/topos-plugin-work/src/executors.ts#WorkExecutorProvider.create` 接收的是 `RunContext`，创建的
  `WorkExecutorProviderHandle` 又在运行中关闭。这说明 descriptor 和真实资源寿命尚未建立可执行关系。

### 2.3 Work 的生产优先级明确绕过 slot

- `packages/topos-plugin-work/src/runtime.ts#workStoreFor` 的判据是：

  ```ts
  work.executors !== undefined || slotAccess === undefined
    ? undefined
    : createWorkExecutorScopeFromSlots(...)
  ```

  随后又取 `work.executors ?? executorScope?.registry`。显式字段天然压过 slot。

- `packages/topos-host/src/run-wiring.ts#extensionsOf` 无条件把 `input.executors` 写进
  `WorkConfig.executors`。
- `runWiringOf()` 在最开头调用 `workRuntimeFor()`，后者进入
  `packages/topos-host/src/work-runtime.ts` 和 `work-executors.ts#createWorkRuntime`，由 Host 直接 import
  Work、Team、External Agent 类型，创建 job/member registry，再通过 `ready(agent, config)` 回填
  `Agent`、最终 `WorkStore` 和工具表。
- 因此 Host 即使激活了 subagent/external-agent 的 consumed-slot 贡献，Work 也不会读取它们。当前
  production Wire 的 owner 仍是 Host 的 `createWorkRuntime()`。
- `packages/topos-cli/src/commands/runtime-plugin-wiring.ts#pluginWiringOf` 正常路径不给 executors，看似能走
  slot；但 `packages/topos-cli/src/commands/external-wiring.ts#withCliExternalAgent` 会在运行级临时创建
  `WorkExecutorRegistry`、直接 `register(EXTERNAL_AGENT_NAMESPACE, ...)`，再写回
  `WorkConfig.executors`。CLI 的关键真实 executor 仍绕开 activation/slot。

### 2.4 现有 provider 还不是完整迁移

- `@topos/plugin-subagent` 与 `@topos/plugin-external-agent` 已声明 `consumedSlots` 并注册 provider；这是
  正确方向，但只覆盖两支。
- `@topos/plugin-team` 没有 `consumedSlots`，其 member executor 仍完全在 Host
  `work-executors.ts#memberExecutor`。
- `@topos/plugin-workflow` 不一定需要独立 executor：它当前把流程实例化为 Work 树，实际派发键由树中
  assignee 决定。不能为了“表格对齐”虚构 provider；只有出现 owned assignee 才消费槽。
- external-agent provider 只是从 `AgentConfig.extensions[EXTERNAL_AGENT_NAMESPACE]` 找 Host/CLI 已经拼好的
  manager；它还没有拥有 manager 的作用域物化，因此当前 provider 是最后一跳适配，不是所有权迁移。
- subagent provider 用 `subagentRegistryFor(run)`，天然是 run 级；其 disposer 会 `interruptAll`。它可作为
  run scope 的第一个真实消费者，但不能证明 session/workspace scope。

### 2.5 `createAgent` 的两阶段不是缺口，也不应被扩成 service locator

- `packages/topos-core/src/composition/agent.ts#createAgent` 已正确执行：
  `createToolSuite` → `installAgentExtensions` → 合并工具 → expert whitelist → `start()`。
- `packages/topos-core/src/composition/agent-extensions.ts#installAgentExtensions` 解决的是同一次 run 中
  suite/tools/interceptors/claim/settle/prepare 的同一性；它不负责插件发现、generation、user/workspace/
  session 资源或 slot 依赖。
- Work executor registry 在 `createToolSuite` 期间由 `workStoreFor()` 取用，Host 的 `ready()` 又要在
  `createAgent()` 后回填 agent/tools/store。这个环是真实的，但解法应放在 plugin run materialization/
  attachment：先物化本轮 provider handle 并把 executor access 原子写入配置，再调用 `createAgent`；
  agent 产生后需要回填的领域状态由 owning plugin 的 run attachment 持有。把 Host registry 包成 provider
  会保留原环和原所有权。

### 2.6 MemberRegistry 证明了为什么必须有 session scope

- `packages/topos-plugin-team/src/member-registry.ts` 明确裁决成员名册是 session 级，成员可活过团长的一次
  run，父 run 结束不能取消它。
- `packages/topos-plugin-team/src/runtime.ts#createMemberRegistryPool` 目前按 sessionId 手工建池；Host
  `packages/topos-host/src/session-pools.ts#createSessionPools` 持有这个插件领域池。
- `teamAgentExtension()` 每次 run 调 `pool.of(sessionId)` 并 `reopen()`；这正是在缺失 session activation
  时用手写池模拟生命周期。
- Host 的 core `SessionContext` 当前在每次 run 装配时打开、在该 run 收尾时 dispose；产品会话表与 core
  `SessionContext` 不是同寿命。若实现方简单把 plugin session scope 绑到这个临时对象，成员会重新被
  run 收场误杀。组合根必须以产品会话的 create/archive/remove 边界打开/关闭 plugin session scope，
  run 只引用它。
- `SessionPools.close()` 目前没有 `members.dropAll()`；Host 收场对成员的兜底依赖别处取消，并非统一
  session disposer。四层 runtime 落地时要用契约用例暴露这类遗漏，不能继续加手工清理点。

## 3. 单一根因假设与证伪结果

**假设：**生产 Work slot 不生效，是因为统一 runtime 没有四层物化与 scope-bound slot access；Host/CLI
为弥补这一缺口直接持有领域资源，并通过 `WorkConfig.executors` 优先级遮蔽 slot。

该假设同时解释以下现象：

- synthetic slot 单测可绿，而真实 Host 仍必须 import `createWorkRuntime`；
- 关闭/撤销插件只会让未来 `consumers()` 少一项，已取出的 executor/control/value 仍可调用；
- Team 必须把 session 名册池放在 Host；
- external-agent provider 必须反读 Host 已注入的 manager；
- Work executor descriptor 写 workspace，但实现只能拿 run；
- CLI 与 Host 各有一套不同的显式 registry 逻辑。

反假设“只要删掉 `work.executors ??` 的左支就行”不成立：删掉后 Host 的 job/member executor 会消失，
且 Team 没有 slot contribution；即使临时把 Host registry 注册成一个 consumer，插件停用仍不能撤销 Host
资源，generation 与 scope 仍不生效。反假设“`createAgent` 再加一个 callback 就够”也不成立：它只能
处理 run，无法解释 user/workspace/session 生命周期和 MemberRegistry。

## 4. 最小公共契约

### 4.1 明确 process activation 与四层数据作用域

不要复用一枚 `PluginScopeKind` 混称五层。最小形状应是：

```ts
type PluginDataScopeKind = 'user' | 'workspace' | 'session' | 'run';

interface PluginScopeIdentity {
  readonly plugin: PluginIdentity; // 含 generation
  readonly kind: PluginDataScopeKind;
  readonly id: string; // 来自组合根既有事实
  readonly epoch: number;
}

interface PluginScopeHandle {
  readonly identity: PluginScopeIdentity;
  assertActive(): PluginScopeIdentity;
}
```

process activation 继续由 `PluginActivation` 表达；它是 factory/descriptor 的 generation 边界，不是用户
数据作用域。`id` 不由插件生成：userId/workspaceId/sessionId/runId 均取组合根当前已经持有的事实，避免
第二份身份真相。

### 4.2 注册的是 scope factory，不是下层活对象

不需要四张业务 registry。Node API 只需一个领域无关 lifecycle contribution：

```ts
interface PluginScopeContext<K extends PluginDataScopeKind> {
  readonly scope: PluginScopeHandle;
  readonly parent: PluginScopeHandle | undefined;
  readonly platform: PluginPlatformAccess<K>;
  readonly slots: PluginExtensionSlotAccess;
}

interface PluginScopeResource {
  close(): void | Promise<void>;
}

interface PluginLifecycleContribution {
  openUser?(ctx: PluginScopeContext<'user'>): PluginScopeResource | Promise<PluginScopeResource>;
  openWorkspace?(
    ctx: PluginScopeContext<'workspace'>,
  ): PluginScopeResource | Promise<PluginScopeResource>;
  openSession?(
    ctx: PluginScopeContext<'session'>,
  ): PluginScopeResource | Promise<PluginScopeResource>;
  openRun?(ctx: PluginScopeContext<'run'>): PluginScopeResource | Promise<PluginScopeResource>;
}
```

名字可以调整，但语义不能退：process `activate()` 只注册 factory；runtime 才在对应边界调用 factory；
资源只引用父 scope handle；close 先增 epoch、再逆拓扑/逆注册顺序 await disposer。

不要让 Host 向 factory 传 `MemberRegistry`、`WorkExecutorRegistry` 或 `ToposHost`。平台端口必须保持
领域无关；插件间协作只经声明过的 slot。

### 4.3 slot access 必须是 scope-bound lease

保留 manifest 的 `providedSlots/consumedSlots` 作为唯一声明真相；不新增手写 ownership map。运行时从
manifest + activation registrations 对账后签发：

```ts
interface PluginSlotLease<T = unknown> {
  readonly owner: PluginIdentity;
  readonly scope: PluginScopeIdentity;
  value(): T; // 每次调用先 assertActive
  release(): void; // 幂等；通常由 scope runtime 统一调用
}

interface PluginExtensionSlotAccess {
  consumers<T = unknown>(id: string): readonly PluginSlotLease<T>[];
}
```

也可把 guard 包在 method proxy 中，但必须满足同一可观察语义：旧 generation 或已关闭 scope 的迟到
调用稳定抛 `SCOPE_EXPIRED`，不能继续调用裸 value。slot descriptor 的 scope 由提供方 manifest/注册贡献
定义；runtime 只验证“当前 scope 能否向上引用”，不解释 Work 类型。

当前 `consumers()` 直接返回 value 的 API 必须退役，不能并存成永久逃生口。

### 4.4 run materialize 与 attach 的边界

现有 `PluginRunContribution.materialize()` 与 `attach()` 可以保留，但必须变成四层 runtime 的 run 阶段，
而不是 Host 自己从进程 registry 重新枚举：

- `materialize`：纯投影本轮 `AgentConfig`、prompt vars、optional tool names；不得打开进程或保存活句柄；
- `attach`：在 `createAgent` 前打开 run resource，返回原子 config 与 disposer；失败逆序回滚；
- `createAgent`：只消费已经物化完成的 `AgentConfig`；不认识 plugin runtime；
- `pluginRun.close()`：先让 run epoch 失效，再逆序 await attachment/resource disposer；最后才
  `run.dispose()`。

这保持了 core 两阶段装配，不把 plugin service locator 塞进 core。

### 4.5 Work executor 的最小落点

Work 插件应自己注册一条 run contribution：

1. materialize 自己的基础 `WorkConfig`；
2. attach 从本轮 scope-bound slot access 取得 provider lease；
3. 建立 owner 自己的 executor aggregation scope，拒绝重复 dispatch key；
4. 把唯一 `WorkExecutorAccess` 写入自己的 config 口袋；
5. close 时先让 access fail-closed，再逆序关闭 provider handle。

Host/CLI 不再写 `WorkConfig.executors`，该字段可以先降为包内过渡字段，最后从公共 `WorkConfig` 删除。
这一步不能靠把 `workRuntime.registry` 注册成一个 Host consumer 完成。

不同 executor 的真实寿命必须在迁移时逐项裁决，不能被一个错误的 `run.signal` 一刀切：

| executor       | 已有证据指向的寿命                                             | 迁移要求                                                                                      |
| -------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| subagent       | run                                                            | run close 中止并 await 自己的 registry                                                        |
| team member    | session                                                        | Team session resource 持有 MemberRegistry；run executor 只租用，不在父 run close 时 cancelAll |
| external-agent | user/workspace/session 组合                                    | owning plugin 的长生命周期 runtime 创建；run lease 只撤本轮 sink/store 绑定                   |
| job            | 尚需用既有行为测试裁决，当前实现可活过装配回填且没有统一 close | 先写“父 run 结束后是否继续”红测，再决定 session 或 run；不得凭方便选择                        |

因此 `WORK_EXECUTOR_SLOT scope: workspace` 不能原样当作“所有 executor handle 都是 workspace”。最小可行
解释是：slot definition/provider factory 在 workspace 可见，factory 创建的具体 lease 按其 lifecycle
contribution 所在 scope 回收。若实现不支持这种父定义/子 lease，必须把 descriptor 调整为真实 run scope，
并为 session executor 另设 owner 自己的 session resource；不能继续让 descriptor 与实现相反。

## 5. 状态机

### 5.1 plugin generation

```text
discovered
  → activating
      → active
      → failed (已逆序回滚，registry 不可见)

active
  → draining       // 原子阻止新 scope/run 取得该 generation
  → revoking       // run → session → workspace → user 逆序关闭
      → disabled
      → disabled-with-leaks (deadline 到期或 disposer 失败)
```

进入 `draining` 时先递增 generation 可见 epoch，再切断新 materialization；已经签发的句柄下一次调用即
`SCOPE_EXPIRED`。资源 disposer 失败只进入诊断状态，不得把 registry 重新标 active。

能力开关采用**即时停用**，不是“只影响下一轮”：`capability.set(enabled=false)` 的 RPC 在返回前必须让
对应 capability 及被依赖关系阻断的插件 generation 进入 `draining`，并完成 deadline 内的排空；此刻仍在
执行的 run 也只能持有已经失效的 lease。重新启用必须完整重跑 activation，签发单调递增的新 generation，
不得把旧 registry record 或旧 scope 重新标 active。下一轮 Host/CLI 仍从同一次启用集合快照同时裁决
data run scope、run materialization 与 attachment，不能让 lifecycle 已停而附件仍装上，或反过来。

“先递增 epoch”是整代原子边界：runtime 必须先同步失效该 generation 在**所有已打开 scope**中的 scope
handle、slot lease 与平台代理，然后才允许等待任一 disposer。若第一个 disposer 阻塞，第二个 scope 的
迟到调用仍须立即得到 `SCOPE_EXPIRED`；逐 scope `expire → await close` 不满足此不变量。

#### CLI 环境门闩与 `TOPOS_TEAM` 的双重语义

CLI 的进程 activation 与每轮 materialization 必须消费同一份 manifest 驱动的部署裁决。插件未声明
`capability.environmentKey` 时使用发行 profile 固化进 manifest 的 `defaultEnabled`；声明了环境键但环境
没有设置时仍使用 `defaultEnabled`，不能把“未裁决”误当成“显式开启”。环境存在时，`0`、`false`、
`off` 与空串为显式停用，其余值为显式启用。该规则只解释 manifest，不引入插件 id 对照表。

`TOPOS_TEAM` 在本次统一 activation 后承担**部署门闩与缺省团队名两种语义**：false-like 值停用 Team
plugin，其他非空值启用插件并继续作为缺省团队名，未设置则按 profile 决定是否激活且不自动选择团队。
这项裁决取代 `topos-pluggable-core/tasks.md` 中“`TOPOS_TEAM` 只表示团队名、不是开关”的旧迁移期裁决；
原因是旧裁决只覆盖 Host 临时装配，而统一 plugin runtime 必须在加载行为入口之前拥有可复现的部署策略。
同理，Work、Subagent、Memory 等正式插件分别由自己 manifest 的 `TOPOS_WORK`、`TOPOS_SUBAGENT`、
`TOPOS_MEMORY` 门闩裁决；关闭时不得 activate，也不得在该轮打开 lifecycle、slot 或 run attachment。

### 5.2 每一层 scope

```text
new → opening → active → closing → closed
          │         │        └→ closed-with-leaks
          └→ failed-and-rolled-back
```

不变量：

- `closing` 的第一步是 epoch++，不是最后一步；
- 同级按依赖拓扑正序 open、逆序 close；同插件多个资源按注册正序 open、逆序 close；
- 子 scope 只持有父 handle，父 context 不持有子对象集合；谁 open 谁保存返回 handle、谁 close；
- generation draining 必须拒绝新 scope；已 opening 的事务要么完整 commit，要么完整 rollback；
- 同一 generation 的全部 scope 必须先同步失效，再并行或有序等待 disposer；任何单项 disposer 都不得
  延迟其他 scope/slot/platform lease 的失效；
- close 幂等并返回同一个 Promise，避免两个组合根收场路径越过仍在飞的 disposer。

## 6. 实施顺序

### P1-A：公共契约与纯 runtime（不碰 Work）

1. 在 `@topos/plugin-node-api` 增加 user/workspace/session/run scope identity、context、resource/factory；明确
   process activation 与 data scope 分离。
2. 在 `@topos/plugin-runtime` 建 scope transaction：正序 open、失败逆序 rollback、close 先 expire 再
   await 逆序 disposer。
3. 改 contribution registry，让取值必须经 generation/scope guard；建立 scope-bound slot access。
4. manifest 仍是 slot/依赖唯一真相；activation 对“已声明未注册、注册未声明、scope 不兼容”统一 fail。

### P1-B：两个组合根接通真实四层边界

1. Host 启动 plugin generation 后打开 user scope；打开 WorkspaceContext 时同时打开 plugin workspace；产品
   session create/restore 时打开 plugin session，archive/remove 时关闭；每个 run 打开/关闭 plugin run。
2. 不要把 Host 每轮临时 `openSessionContext()` 当产品 session 生命周期。应由产品 session handle 保存
   plugin session scope，run 装配只引用它；core SessionContext 是否随后提升为真 session 寿命可另做，但
   不能阻塞插件 session scope 正确落地。
3. CLI 一次性模式仍走同一流水线，只是 user/workspace/session/run 连续打开并在 finally 逆序关闭；持续
   CLI 会话复用 user/workspace/session handle。
4. 用 synthetic 插件先证明两组合根完全一致，不引入任一正式插件 id。

### P1-C：Work owner 接管 aggregation

1. 给 Work manifest/run contribution 声明真实物化入口；将 `createWorkExecutorScopeFromSlots` 移到 Work
   自己的 run attach 语义下。
2. 删除 `workStoreFor()` 中“显式 executors 优先、slot 兜底”的双轨；在过渡提交中若两者同时出现必须
   fail-closed，而不是选一个。
3. Host 删除 `extensionsOf(... executors ...)`；CLI 删除 `withCliExternalAgent` 临时创建/注册 registry。
4. 保持 `createAgent` 两阶段不变：插件 run attach 完成后再 `createAgent`。

### P1-D：逐 executor 搬回 owner

1. subagent 先迁：它已有 provider 与明确 run disposer，是最小纵切。
2. Team 新增 consumed-slot 声明；把 `MemberRegistryPool` 从 Host 移为 Team session resource，把 member executor
   与 `ready` 所需的 store/tools/config 同一性留在 Team/Work 的 run contribution，不再由 Host 创建。
3. external-agent 把 manager 与 session/workspace pool 的创建迁入自己的 user/workspace/session lifecycle；
   provider 不再反读 Host 注入 manager。
4. job 先用红测裁定寿命，再从 `host/work-executors.ts` 搬入 Work 自有 lifecycle。
5. workflow 只有在自己拥有新的 assignee 时才消费槽；当前仅实例化 Work 树，不为满足清单虚构 provider。
6. Host 删除 `work-runtime.ts`、`work-executors.ts` 与 `run-wiring-types.ts#executors`，并从 package metadata
   删除相应具体插件依赖；CLI 同步删除领域装配。

### P1-E：drain/disable 与旧轨删除

1. enable/disable 切换先进入 generation state machine，不能只过滤 materialization 或停后台服务。
2. drain 阻止新 run、关闭既有 scope，deadline 后记录 `disabled-with-leaks/outcome-unknown`。
3. 删除裸 `PluginExtensionSlotAccess`、显式 `WorkConfig.executors`、Host/CLI wrapper 与旧 kernel registry 旁路。

## 7. 测试、Wire 与变异计划

### 7.1 runtime 契约用例

- 四层按 `user → workspace → session → run` 开启，按逆序关闭；每层 disposer 逆注册顺序。
- 任一层第 N 个 factory 抛错，只回滚已经打开的 N-1 个；registry 不发布半成品。
- 关闭 scope 后，保存的 platform capability、slot lease、control/tool callback 均稳定抛
  `SCOPE_EXPIRED`；不能只断言调用过 disposer。
- 关闭父 scope 后子 handle 失效；父层不保存子对象集合。
- generation draining 后新 run materialization 被拒，旧 lease 当场失效，disposer 可继续完成。
- provider/consumer scope 方向错误、slot 未声明、重复 cardinality、依赖停用均在 open 前失败。

### 7.2 Work owner 行为用例

- 由真实 manifest/candidate/`activatePlugin()` 注册 Work + synthetic consumer，不直接调用 registry.register；
  打开四层 scope 后创建 Agent，推进 item 到 `in_progress`，只调用 consumer executor 一次。
- consumer disabled/revoked 后下一 run 不再含 dispatch key；上一 run 的旧 access fail-closed。
- provider handle 创建失败时已创建 handle 逆序 dispose；重复 key 不启动任何 executor。
- run close 前先让 access 失效，再 dispose；dispose 中的迟到 dispatch 必须失败。
- Team member 在父 run 结束后仍可继续，session close 才 cancel；subagent 则 run close 即 interrupt。
- Host 与 CLI 用同一个 synthetic catalog 取得相同 executor 集合，零正式插件 import。

### 7.3 真 Wire

- Host：从 `startFilesystemPluginRuntimeHost` 的真实 bundled catalog 开始，经过产品 session、run
  materialization、`createAgent`、`work_update`，观察 owner plugin executor 的可见副作用；测试不得传
  `WorkExecutorRegistry`、不得直接调用 provider.create。
- CLI：同一 fixture 从 catalog root 启动，证明启用时派发、禁用时停摆告警、撤销后旧引用失效。
- MemberRegistry：真实 Host 会话 A 的 run-1 派成员，run-1 收尾不取消；run-2 复用同一 session registry；
  archive A 后取消并释放；会话 B 不可见 A 的成员。
- package boundary：删除/改名 Host `work-executors.ts` 后测试仍绿；Host/CLI 源码和 metadata 对 Work/Team/
  External Agent executor 类型引用归零。

### 7.4 必做变异

逐项改坏并确认指定测试变红，然后逐字节还原：

1. 把 Host 的 `WorkConfig.executors` 显式注入加回来：平台边界/Wire 红。
2. 让 `workStoreFor` 再次优先显式 registry：双轨禁令红。
3. `close()` 先 disposer 后 epoch++：迟到调用契约红。
4. slot lease 返回裸 value：旧 generation 调用契约红。
5. run close 误调 Team `cancelAll`：跨 run 成员用例红。
6. session close 漏掉 Team disposer：archive/Host close 用例红。
7. scope open 失败不逆序 rollback：事务用例红。
8. CLI 恢复临时 `createWorkExecutorRegistry`：CLI catalog Wire/边界红。
9. synthetic Wire 绕过 candidate/activation 直接 `registry.register`：测试结构门禁红。

## 8. 风险与禁止事项

- **禁止 Host provider 包装器。** Host 若把 `workRuntime.registry` 包成 consumed-slot value，表面走了槽，实际
  owner、生命周期和依赖仍在 Host，停用插件也关不掉它。
- **禁止第二真相源。** 不增加 `platformOwnership`、插件 id → scope 表或 Host executor 清单；声明来自
  manifest，运行事实来自 activation registrations，发行选择只来自 distribution policy。
- **禁止把 user 合并进 process。** 当前 Host 常见部署虽只有一个用户，也不能据此固化错误层级。
- **禁止用 `run.signal` 统一代表 disposer。** signal 是中止在飞工作，scope close 是撤销能力与释放资源；
  Team member 已经证明两者寿命不同。
- **禁止让 core 认识 PluginRuntime。** core 的 `createAgent`、suite 和 AgentExtension 两阶段保持领域无关；
  组合根在调用它之前完成 plugin run materialization。
- **禁止一次提交同时迁完所有 owner。** 先落 synthetic 四层 runtime，再 Work owner，再 subagent/team/
  external/job；每个纵切都要有真实 Host/CLI Wire，避免大 diff 里重新制造假 Wire。
- **并发编辑热点。** `plugin-node-api/index.ts`、`plugin-runtime/agent-contributions.ts`、Host `run-driver.ts`、
  CLI `runtime-run-body.ts` 是共享热点，应由同一实现代理串行完成 P1-A/B；各插件 owner 迁移可在基础提交
  后分包并行。

## 9. 完成判据

P1 只有同时满足以下条件才能关闭：

- runtime 存在真实 user/workspace/session/run scope transaction 与 epoch-bound handle；
- Host/CLI 只递领域无关平台事实，不创建/保存 Work、Team、External Agent registry；
- Work executor 只从 manifest 声明并经 activation 的 slot contribution 得到；
- MemberRegistry 不再由 Host 持有，且 run/session 的不同寿命有 Wire 证明；
- disable/drain 后新运行不可见、旧引用 fail-closed、disposer 被等待；
- synthetic bundled 与 installed fixture 均能零平台代码变化贡献 executor；
- 删除所有 Host/CLI 显式 executor 注入后，真实 Work 派发仍通过。

在此之前，`createWorkExecutorScopeFromSlots` 的包级测试可以记为局部 Green，但不能记作生产 Wire，更不能
把 Work/Team/External Agent 的迁移状态改为“关闭”。
