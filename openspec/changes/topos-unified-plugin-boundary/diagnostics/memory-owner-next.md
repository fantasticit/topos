# Memory owner 下一批迁移诊断

> 诊断基线：`feat/unified-plugin-boundary`，`HEAD=8d412c94`（2026-10-05），并以诊断时共享工作树的最新内容为准。
> 本文只记录事实、边界裁决与可独立提交的实施切片；不修改生产代码，也不把尚未落地的方案写成完成。

## 1. 结论

Memory 的提示词标志所有权已经迁回插件：`@topos/plugin-memory` 的 prompt contribution 声明
`flagNames: ['memory']`，run contribution 物化本轮真值，Host/CLI 的保留标志表不再 import
`MEMORY_PROMPT_FLAG`。下一批不应再碰这条已闭合链。

诊断后的实施已经闭合两项：Host/CLI 的 registry 缺席 fallback 已删除；通用模型绑定访问面已增加
`embedding(key, options)` 与 `completePrompt(key, options)`，具体 transport factory 只由组合根注入。剩余断点
集中在四处，而且有明确依赖顺序：

1. 两个组合根暂时仍识别 Memory 私有模型槽并把通用 access 的端口写入旧配置；
2. 两个组合根仍构造 Memory 配置口袋、协调器与持久化；
3. Host 仍持有候选整理的跨运行执行池、恢复器、生命周期 id 与设置；
4. Host/CLI 的直接依赖、源码 alias 和 dependency-audit 白名单仍因此存在。

registry 缺席 fallback 已按原裁决删除。生产 Host 与生产 CLI
都先启动统一插件运行时，再把一张 registry（即使是空表）交给组合根。`undefined` 只剩测试、嵌入式
调用与低层构造器的兼容入口；它的正确语义是“没有插件目录，因此零插件贡献”，而不是“平台暗中
复活 Memory”。独立空 catalog 验收已经守住 Host/CLI，不再让停用、撤销、未安装和加载失败绕过 owner。

删除 fallback 与删除组合根 `MemoryConfig` 是两刀，不能混为一谈。前者已经完成：生产路径
有 registry，而当前 Host/CLI 仍会给 catalog 工具提供平台侧 MemoryConfig，所以真实 catalog 行为不受
影响。反过来，组合根配置不能先删；当前 catalog 工具贡献 `memoryToolExtension()` 会从
`AgentConfig.extensions[MEMORY_CONFIG_KEY]` 读取配置，若 owner 尚未接管就删配置，目录虽登记四个工具扩展，
求值后却得到空工具表。正确顺序是先独立删除 fallback，再建立通用模型契约，最后用一次原子运行时切换把
配置、模型、持久化和候选生命周期一并交给 owner。

## 2. 当前真实调用链

### 2.1 生产 registry 始终存在

#### Desktop Host

调用链：

```text
topos-host/src/main.ts
  startFilesystemPluginRuntimeHost(...)
  → plugins.registry
  → createDesktopHost({ pluginContributions: plugins.registry })
  → ToposHost.pluginContributions
  → runWiringOf()
  → materializeAgentContributions(registry, enabledPluginIds)
```

精确位置：

- `packages/topos-host/src/main.ts:394-415`：生产 sidecar 先启动 filesystem plugin runtime，并把
  `plugins.registry` 传给 `createDesktopHost`。
- `packages/topos-host/src/host.ts:168,207`：Host 保存 registry。
- `packages/topos-host/src/run-wiring.ts:562,594`：运行装配把 registry 交给 run 与 agent contribution
  materializer。

`HostOptions.pluginContributions` 仍是可选的，且大量 Host 单测直接 `new ToposHost()`。这只能证明低层测试
与嵌入入口允许“无插件 Host”，不能证明无 registry 时应自带 Memory。无 registry 的正确降级是零插件。

#### CLI

调用链：

```text
topos-cli/src/cli.ts#runCli
  startFilesystemPluginRuntimeHost(...)
  → dispatch({ pluginContributions: plugins.registry })
  → run/repl options
  → capabilitiesOf()
  → pluginWiringOf(..., pluginContributions)
  → materializeAgentContributions(registry, enabledPluginIds)
```

精确位置：

- `packages/topos-cli/src/cli.ts:120-145`：每次正式 CLI 调用都启动 filesystem plugin runtime，并把
  registry 交给 `dispatch`。
- `packages/topos-cli/src/commands/run.ts:261-276`：REPL 继续传 registry。
- `packages/topos-cli/src/commands/connect.ts:82-128`：一次性运行打开进程并启动 kernel plugins，同时把上层
  registry 传入 agent run options。
- `packages/topos-cli/src/commands/runtime-options.ts:73-74`：运行契约仍把 registry 写成可选，服务测试替身与
  嵌入调用。

直接调用 `dispatch`、`createInProcessConnector` 或 `openReplSession` 的测试可以不给 registry；这种调用的
正确含义同样是零 catalog contribution。测试若需要 Memory，必须显式启动真实目录夹具或注入 synthetic
registry，不能依赖生产 fallback。

### 2.2 `catalogActive` 已经明确规定空 registry 与缺席 registry 的差别

`packages/topos-plugin-runtime/src/agent-materialization.ts:197-238`：

- `registry === undefined` 返回 `catalogActive: false` 和三组空 contribution；
- registry 存在时，即使 `registry.list()` 为空，也返回 `catalogActive: true`；
- 文件内 `:229` 的注释已经裁决：“空表仍代表组合根明确加载了零插件，不得误走静态 fallback”。

问题不在 materializer，而在 Host/CLI 随后又把 `catalogActive: false` 解释成“静态装 Memory”。这与
`undefined = 无目录` 的语义冲突。

## 3. 切片 A：先把基础 MemoryConfig 归还 owner

### 3.1 现状与断点

Host：

- `packages/topos-host/src/run-wiring.ts:398-436#extensionsOf` 直接写
  `[MEMORY_CONFIG_KEY]: memory`。
- `runWiringOf:517-546` 先调用 `createNodeMemoryPersistence(input.run)`，再把 repository、coordinator、
  embedding 与 proposal scheduler 拼成 `MemoryConfig`。
- `pluginWiringOf:561` 还保留 `memory: MemoryConfig = {}` 参数；这使无真实 owner 的单测也能静态装配。

CLI：

- `packages/topos-cli/src/commands/runtime-plugin-wiring.ts:50-55#memoryFactsOf` 与
  `:135-143#memoryConfigOf` 构造配置。
- `pluginWiringOf:229-239` 无条件把 `[MEMORY_CONFIG_KEY]: memory` 放进平台 extensions。
- `memoryConfigOf` 直接 `createFileMemoryMutationCoordinator({ root: workspace.process.home })`，而仓库骨架已
  明确：memory/coordinator 不是平台注册 seam，是插件配置口袋里的私有实现。

真正 owner：`@topos/plugin-memory`。

### 3.2 所需通用平台契约

现有 `PluginRunContribution.materialize()` 已足够表达基础配置，不需要新增 Memory 专用字段：

- `PluginRunContext.workspace` 已提供 `ProcessContext`、user/workspace identity 与 DocStore；
- Memory Node runtime 可以自行创建跨进程 mutation coordinator；
- Memory repository 已能从 `RunContext` 懒建，基础 materialization 不必提前 new repository；
- `PluginRunMaterialization.extensions` 已有同名 owner 冲突闸门。

最小 owner 行为：Memory run contribution 物化：

```text
extensions[MEMORY_CONFIG_KEY] = {
  coordinator: owner 创建的 file coordinator
}
```

同时保留已经存在的 `MEMORY_MODEL_CONTEXT_KEY` 与 prompt flag 物化。不要让组合根先放一个
`MEMORY_CONFIG_KEY` 再让 owner 覆盖；当前 `PLUGIN_RUN_EXTENSION_SHADOWS_PLATFORM` 正确地拒绝这种双 owner。

协调器的缓存粒度必须由 owner 明确：同一 `ProcessContext/home` 复用，process/plugin generation 撤销时释放。
若 coordinator 本身无 close，仍要用 WeakMap 或插件 process data scope 保证不会按 run 无限增长。

### 3.3 删除清单

切片完成后删除：

- Host `run-wiring.ts` 的 `MEMORY_CONFIG_KEY`、`MemoryConfig`、`createNodeMemoryPersistence` 基础配置用途；
- Host `extensionsOf(..., memory)` 的 `memory` 参数与 `[MEMORY_CONFIG_KEY]` 字段；
- Host `pluginWiringOf(..., memory, ...)` 的 Memory 参数；
- CLI `runtime-plugin-wiring.ts#memoryFactsOf`、`#memoryConfigOf`；
- CLI 对 `MEMORY_CONFIG_KEY`、`MemoryConfig`、`createFileMemoryMutationCoordinator` 的 import；
- CLI `CapabilityModelPorts.embedding` 暂不在本切片删除，由切片 C 处理。

Host 的 proposal persistence 暂时不能在本切片删除：它与跨运行 pool/organizer 一起迁，见切片 D。为避免
Host 与 owner 同时声明 `MEMORY_CONFIG_KEY`，proposal scheduler 必须先通过临时的通用 owner attachment 合并，
或 A 与 D 在同一串行分支完成但分成两个 commit。不能恢复“平台配置 + owner 配置后写覆盖”。

### 3.4 Red / Wire / 变异

Red：

- Memory run contribution 在只有 workspace/model/policy 通用事实时，物化 `MEMORY_CONFIG_KEY`；
- 同一 process 的两次 run 不产生彼此失联的协调器；不同 home/process 不共享；
- 显式调用 Memory 独立装配 API时，已有 `MemoryConfig` 的兼容优先级不被反转。

Wire：

- Host 与 CLI 都从真实 filesystem catalog 启动 Memory；不向 `pluginWiringOf` 传 Memory 参数，四个工具仍
  出现在冻结的 `run.tools` 中；
- 写入后下一轮/另一宿主读取到同一条长期记忆，证明 file coordinator 与标准路径仍生效；
- 停用 Memory 后 extension key、工具、拦截器同时消失。

变异：

- 删除 owner 的 `MEMORY_CONFIG_KEY` 物化：Host/CLI Wire 必须因四工具缺席或写入失败而红；
- 把 coordinator 改为每 run 新建且不共享：跨运行并发写/修订用例必须红；
- 在 Host/CLI 重新写入静态 `MEMORY_CONFIG_KEY`：package boundary 测试必须红。

## 4. 切片 B：删除 registry 缺席的静态 fallback（已完成）

### 4.1 诊断时现状与当前结果

Host：

- `packages/topos-host/src/run-wiring.ts:594` 取得 `catalog`；
- `:617-629` 在 `catalog.catalogActive === false` 时调用 `memoryToolExtension(memory)`，随后再拼 kernel 与
  catalog 工具。

CLI：

- `packages/topos-cli/src/commands/runtime-plugin-wiring.ts:228` 取得 `catalog`；
- `:272-295` 在 `catalog.catalogActive === false` 时调用 `memoryToolExtension(memory)`。

诊断时这两条 fallback 不只是测试便利：它们直接绕过 manifest 对账、generation guard、enabled owner 集合、
停用/撤销生命周期和工具 presentation authority。静态工具还闭包了一份组合根创建的 MemoryConfig，因此
同时保留了切片 A 的错误所有权。当前两条分支与 import 均已删除，空目录验收覆盖 Host/CLI。

### 4.2 是否可安全删除

结论：**产品路径已安全删除，无 registry 的兼容行为已经有意改为零插件贡献。**

依据：

1. Host production `main.ts:394-415` 总是传 registry；CLI production `cli.ts:120-145` 同样总是传；
2. 存在但为空的 registry 已经不会走 fallback；所以“发行目录为空”今天本就没有 Memory；
3. 只有 registry 为 `undefined` 才会静态复活 Memory，这一状态没有 manifest、没有 activation，也无法表达
   enabled/disabled，保留它与统一边界目标直接矛盾；
4. `plugin-memory/src/plugin.ts` 已登记同一 `memoryToolExtension()`，真实目录路径已有替代者；
5. 删除会影响不少直接构造 Host/connector 的测试，但那是夹具没有声明所需插件，不是生产兼容需求。

它没有 owner 迁移前置条件：删除 fallback 时保留现有组合根 MemoryConfig，真实 registry 工具仍可读取配置。
需要刻意接受的兼容变化只有一项：直接构造无 registry Host/connector 的调用从“暗带 Memory”变成“零插件”。

### 4.3 删除清单

以下 Memory fallback 项均已完成；`catalogActive` 属于可另行清理的 runtime 字段，不是本切片完成前提：

- Host `run-wiring.ts:617-618` 的 `catalogActive ? [] : [memoryToolExtension(memory)]`；
- CLI `runtime-plugin-wiring.ts:272-285` 的同类分支；
- 两文件对 `memoryToolExtension` 的 import；
- 若此后无其他消费者，`MaterializedAgentContributions.catalogActive` 字段本身也可在单独 runtime 小切片删除；
  不要在 Memory commit 顺手删，先全仓 `rg catalogActive` 确认只剩这两处。
- 测试里依赖 fallback 的 fixture 改成真实 Memory plugin runtime fixture；测试明确“无 registry = 零 Memory”，
  不能偷偷在公共 support helper 给所有 Host 塞 Memory。

### 4.4 Red / Wire / 变异

Red：

- Host/CLI 各加一条无 registry 测试：`run.tools` 不含 `memory_*`，extensions 不含 `topos.memory`；
- 空 registry 与 undefined registry 对 Memory 的外部行为一致，均为零贡献；
- registry 有 Memory、enabled 时四工具存在；disabled/revoked 时四工具消失。

Wire：

- 必须断言真实 `startFilesystemPluginRuntimeHost → registry → materializeAgentContributions → createAgent →
run.tools`，不是直接把 `memoryToolExtension()` 塞给被测函数；
- Host/CLI 各覆盖一次真实写→搜，防止只验证名字存在的假绿。

变异：

- 暂时恢复 fallback：无 registry 测试应精确变红；
- 让 disabled owner 仍进入 materializer：disabled Wire 变红；
- 绕过 manifest tool declaration：descriptor authority 用例变红。

## 5. 切片 C：模型资源只由 owner 解释槽键（通用契约已完成，owner 消费待迁）

### 5.1 现状与调用链

Host 当前 `modelResourcesOf`：

```text
readModelDoc
  └─ createAuxiliaryModelBindingAccess(doc, transportFactory, Memory keys)
       ├─ MEMORY_EMBEDDING_MODEL_SLOT.key → access.embedding
       └─ MEMORY_ORGANIZER_MODEL_SLOT.key → access.completePrompt
       + desktopConfig.memoryProposals
       + MEMORY_ORGANIZER_PROMPT_FILE
       → createMemoryOrganizer
```

CLI 当前 `modelPortsOf`：

```text
readSystemConfig.models
  └─ createAuxiliaryModelBindingAccess(models, transportFactory, Memory embedding key)
       └─ MEMORY_EMBEDDING_MODEL_SLOT.key → access.embedding
```

真正 owner：Memory manifest 已在 `packages/topos-plugin-memory/package.json:52-91` 声明 embedding 与 organizer
两个槽；`src/model-slots.ts` 也定义运行时键。组合根只应提供绑定访问面，不应 import 任一槽常量。

### 5.2 所需通用平台契约

`AuxiliaryModelBindingAccess` 现在提供 `embedding(key, options)` 与
`completePrompt(key, options)`，它只由组合根持有，必填 allowlist 在构造时快照且缺省拒绝。
`PLUGIN_MODEL_BINDINGS_CONFIG_KEY` 中的是另行新建的 frozen legacy `PluginModelBindingAccess`，只含
`resolve(key)`。该 legacy 方法仍暴露 apiKey，共享 AgentConfig 也尚未按 owner 隔离；因此
本切片只封装了新的两种 transport 调用，没有声称整个 access 已收口凭据。Memory owner 在
`materialize()` 阶段仍拿不到 auxiliary access。

最小通用解法二选一，优先第一种：

1. 在 `PluginRunContext` 增加只读、领域无关的 `modelBindings: PluginModelBindingAccess`；Host/CLI 传同一份
   已按 enabled manifest keys 裁过的访问面。插件按自己的 manifest 槽键调用 `resolve`。
2. 把模型端口构造放入 `PluginRunContribution.attach()`，从最终 config 的通用 access 读取，再返回更新后的
   config。该方案能工作，但会让基础工具配置直到 attachment 才出现，需证明 createAgent 前已经完成。

不要给 `PluginRunContext.model` 增加 `memoryEmbedding`/`organizer`，也不要把 `hostKind` 暴露给插件。主模型
`contextWindowTokens` 与插件模型绑定是两件事：前者是本轮主模型事实，后者是 manifest 声明的辅助资源。

组合根 auxiliary access 已具备 `embedding(key, options)` 与 `completePrompt(key, options)`：
Memory owner 后续不应自己创建 transport 或解释 OpenAI 协议。但在 runtime 能以不可伪造的 owner identity
绑定 manifest 槽键之前，不得把这两个方法暴露给共享插件 config，也不得让插件自报 owner/key。

### 5.3 删除清单

- Host `run-wiring.ts` 对 `MEMORY_EMBEDDING_MODEL_SLOT`、`MEMORY_ORGANIZER_MODEL_SLOT`、
  `MEMORY_ORGANIZER_PROMPT_FILE`、`createMemoryOrganizer`、`EmbeddingProvider`、`MemoryOrganizer` 的 import；
- Host `WiringFacts.memoryEmbedding/memoryOrganizer` 与 `modelResourcesOf` 的两个 Memory 返回字段；
- Host `enabled.has('memory')` 两处和 desktop setting 判定；
- CLI `runtime-capabilities.ts` 对 `MEMORY_EMBEDDING_MODEL_SLOT` 的临时识别仍待 owner 切换；对
  `embeddingProviderFor` 的直接调用已经删除；
- CLI `CapabilityModelPorts.embedding`；
- CLI `runtime-plugin-wiring.ts#memoryEmbeddingConfigFor` 调用。

### 5.4 Red / Wire / 变异

Red：

- 双槽测试：embedding 与 organizer 各绑定不同 profile，owner 不混用；
- 未绑定 embedding 时保持词法检索，绝不制造默认 profile；
- organizer 未绑定或设置关闭时不调 completion；
- 显式 `MemoryConfig.contextWindowTokens` 仍优先于通用主模型事实，既有兼容优先级不变；
- disabled/revoked Memory 即使 bindings 仍在 config 文档也不得 resolve/调用。

Wire：

- Host：真实 manifest modelSlots → capability binding → run context/access → Memory owner → organizer/embedding；
- CLI：同一路径只启用 embedding，未启用 organizer设置时不产生后台候选；
- Wire 断言具体 transport 请求，而不只断言 extension 中出现一个函数。

变异：

- 交换两个槽键、忽略 enabled key 裁决、未绑定时构造假 provider、把 run signal传给必须跨 run 存活的
  organizer；对应测试必须红。

## 6. 切片 D：持久化、候选整理与跨运行生命周期归 owner

### 6.1 现状与断点

Host `runWiringOf` 当前拥有完整候选运行时：

- `run-wiring.ts:517` 根据 `workspace.scope.paths.memory` 拼 proposal coordination key；
- `:518` 调 `createNodeMemoryPersistence(run)`；
- `:520-540` 调 `createMemoryProposalWorkRuntime`，传 Work store、organizer、Host lifecycleId、Host execution pool
  和 Host notice frame；
- `:547-550` 用 `withMemoryProposalRecovery` 改写 agent extensions；
- `:552-554` 用 `ready(config)` 回填 Work store 所需的最终 config。

跨运行资源也在 Host：

- `packages/topos-host/src/session-pools.ts:34-37,58-80` import/创建/关闭
  `MemoryProposalExecutionPool`；
- `packages/topos-host/src/host.ts:151-154` 暴露 `memoryProposalExecutions`；
- `packages/topos-host/src/host.ts:173` 的通用 `lifecycleId` 被 Memory 工作项租约直接消费。

真正 owner：Memory 已在 `plugin.ts` 注册 consumed Work executor slot，`work-executor.ts` 已持有 scheduler、
recovery、execution pool 和 provider。Host 只因缺少 owner 的 process/run lifecycle 连接才代为拼装。

### 6.2 所需通用平台契约

建议用现有两层拼合，不新增 Memory Host API：

- **process/plugin generation 层**：Memory `background-service` 或 process data scope 创建 owner state：
  `{ lifecycleId, executionPool, coordinator, settings }`；disable/revoke/host close 时 `cancelAll` 并释放。
- **run 层**：Memory run attachment 从 process owner state、`RunContext`、通用 model binding access 与
  `extensionSlots` 取得资源，创建 persistence/proposal runtime，把 scheduler 写入自己的 MemoryConfig，把
  recovery agent extension写回 config，并在 `ready(agent, config)` 后取得最终 Work store。
- **Work 协作**：继续使用已经存在的 `WORK_EXECUTOR_SLOT` 和
  `memoryProposalWorkExecutorProvider`，Host 不 import `workStoreFor` 来替 Memory 组装执行体。
- **notice**：attachment context 已有通用 `events` sink，Memory 直接发结构化 notice；Host 不生成
  `MEMORY_ORGANIZER`。

若 background-service 在 CLI 尚无宿主，Memory 必须明确降级：基础写搜改删与召回可用，候选 organizer关闭。
不要为对齐桌面端而在 CLI 新造半套长期后台服务。

### 6.3 删除清单

- Host `run-wiring.ts:517-550` 全部 Memory proposal runtime；
- Host 对 `createNodeMemoryPersistence`、`createMemoryProposalWorkRuntime`、`withMemoryProposalRecovery`、
  `workStoreFor` 的 Memory用途；
- Host `session-pools.ts` 的 `memoryProposals` 字段、构造与 `cancelAll`；
- Host `host.ts#memoryProposalExecutions`；
- Host 生成 `MEMORY_ORGANIZER` notice 的分支；
- owner落地后，`runWiringOf.ready` 若只为 Memory存在则一并删除；若仍有其他消费者，改成领域无关命名。

### 6.4 Red / Wire / 变异

Red：

- 同一 process 两轮共享 execution pool，新一轮能取消/接管上一轮同一 attempt；
- 不同 process/lifecycle 不共享；旧 lifecycle 的 in-progress item被新 lifecycle安全接管；
- revoke/disable/host close 会取消全部 owner execution，且无未处理 rejection；
- run close 取消本轮在途 organizer，但不删除持久工作项；下一 run 等旧 attempt 收场后重读并恢复；
- Work 插件缺席时 Memory 基础能力仍工作，organizer明确降级，不把 Work改成 required dependency。

Wire：

- 真实 Host catalog：成功轮次→持久 Work item→organizer→proposal→下一轮 recovery；
- 停用 Memory 后 scheduler、executor provider、background state同时撤销；重新启用得到新 generation/lifecycle；
- CLI 真实 catalog：无 Host background-service仍能写搜改删，不创建 proposal后台任务。

变异：

- execution pool改为每 run 创建、把 organizer绑到 `run.signal`、漏 `cancelAll`、固定 lifecycle id、先关 Work
  scope再settle proposal；每项至少一条生命周期/Wire测试红。

## 7. 切片 E：Memory 设置面归 owner

### 7.1 现状与调用链

Host：

- `packages/topos-host/src/desktop-config.ts:92-93,159,182-184` 把 `memoryProposals` 放在桌面配置；
- `packages/topos-host/src/control.ts:196,489-495` 暴露 `desktop.remember-memory-proposals`；
- `run-wiring.ts:386-393` 读取该字段决定 organizer。

App 当前调用链：

```text
features/memory/data/memory-commands.ts#readMemorySnapshot
  → plugin.call(memory.proposals.list)             # owner control，正确
  → desktop.settings.memoryProposals               # Host 私有旁路，错误

#setMemoryProposalFormation
  → desktop.remember-memory-proposals              # Host 专用 RPC，错误
```

真正 owner：Memory。该开关只控制 Memory organizer，不是桌面宿主策略；CLI 可没有设置 UI，但仍应读取同一份
owner doc 后明确降级。

### 7.2 所需通用平台契约

无需新增平台字段。Memory control 已有 plugin-scoped DocStore context，可增加：

- `memory.settings.get`；
- `memory.settings.update`（只接受明确 schema，例如 `{proposalFormation:boolean}`）；
- owner background/run state在每轮读取同一文档或订阅 owner自己的变更。

App 最终应由 Memory `settings` surface 调 owner control；在 surface 完成前，旧 App 页面也应先改走
`callPluginControl`，不得继续写 desktop config。Host 的 `desktop.settings` 返回不再包含该字段。

### 7.3 删除清单

- Host `DesktopConfig.memoryProposals`、JSON parse/write分支；
- Host control route与 `rememberMemoryProposals`；
- Host `run-wiring.ts` 对 desktop setting 的 Memory判定；
- App 对 `desktop.settings.memoryProposals` 与 `desktop.remember-memory-proposals` 的读取/写入；
- 相关 Host/App contract夹具与旧RPC gallery mock。

旧 `config.json.memoryProposals` 若已有用户数据，需要 Memory migration owner声明 legacy source并一次性认领；不能
让 Host 长期双写兼容。迁移后旧字段不再被生产读取。

### 7.4 Red / Wire / 变异

Red：

- owner settings schema：缺省 false、true/false往返、坏值 fail-closed、不同 home隔离；
- migration：旧 desktop字段只迁一次，已有 owner设置优先，不覆盖显式新值；
- disabled/unavailable owner时 App 设置调用明确失败，不回退旧 desktop RPC。

Wire：

- App/Surface `plugin.list → plugin.call(memory.settings.get/update)`；Host transport不得出现
  `desktop.remember-memory-proposals`；
- 重启 Host 后设置保留并真实影响下一轮 organizer。

变异：

- 恢复旧RPC fallback、反转默认值、让旧字段覆盖新设置、停用 owner仍返回缓存设置；对应测试必须红。

## 8. 切片 F：依赖、alias 与边界门禁收口

当前直接边：

- `packages/topos-host/package.json:41`；
- `packages/topos-cli/package.json:41`；
- Host `tsconfig.json:22` 的生产源码 alias；
- Host `vitest.config.ts:90-94`、CLI `vitest.config.ts:69-73` 的裸包与 `/node` alias；
- Host `test/package/dependency-audit.test.ts:90,104`、CLI同文件 `:97,107` 显式允许 Memory 欠账。

这些只能在 A-E 之后删除。`@test-plugin/memory` 是 Host Wire 加载真实插件入口的测试 alias，可保留在测试配置；
不要为了“字符串清零”把真实纵切改成 synthetic 假插件。但生产 `@topos/plugin-memory` 与 `/node` alias必须删。

Red：先把 dependency audit allowlist 删除，让现存生产 import报红。Wire：Host/CLI从发行目录按 manifest加载
Memory，包源码中不 import owner。变异：任一生产文件重新 import Memory、package.json重新加依赖、配置重新加
生产 alias，都应被 package boundary测试杀死。

## 9. 建议提交顺序与相互依赖

上面的 A-E 是诊断关注面，不等于五个都能独立切换生产 owner。`MEMORY_CONFIG_KEY` 只能有一个 owner，而
organizer scheduler 又是该配置的一部分；因此基础配置、模型资源和候选生命周期的**生产切换必须是同一个
原子提交**。硬拆会产生两种坏中间态之一：平台与插件双写同一 extension key，被 shadow 闸门拒绝；或平台
先删配置，catalog 工具静默返回空表。

真正可独立提交的顺序如下：

| 顺序 | 独立提交                                                                                                      | 前置                        | 允许保留的临时状态                                                            |
| ---- | ------------------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------- |
| 1    | B：删除 Host/CLI registry 缺席 fallback（已完成）                                                             | 当前生产入口已恒有 registry | 组合根暂时继续提供 MemoryConfig，真实 catalog 行为不变                        |
| 2    | C-contract：增加仅组合根持有的辅助模型绑定 access，并让 Host/CLI 只经该 access 消费（已完成）                 | 无                          | Memory owner 暂不消费；legacy resolve 仍共享且暴露 apiKey；组合根仍识别其槽键 |
| 3    | E-owner：Memory settings doc/control/migration                                                                | 无，可与 2 并行             | App 与 Host 暂时仍走旧设置，owner control 已可独立 Wire                       |
| 4    | A+C-consumer+D+E-switch：原子迁移 MemoryConfig、模型、持久化、pool/recovery，并把 App/Host 设置读写切到 owner | 2、3                        | CLI 明确没有 organizer background service，但基础记忆必须可用                 |
| 5    | F：删除 Host/CLI 依赖、alias 与 allowlist                                                                     | 4                           | 测试可保留真实插件入口 alias                                                  |

第 1 刀的 Red 应先固定“无 registry = 零 Memory”；它不等待 owner配置。第 2、3 刀只建立通用契约与 owner
控制面，不改变现有 Memory 运行行为。第 4 刀虽然修改面较大，却是 extension key 单一所有权与设置即时生效
共同要求的最小原子边界；不能为了提交看起来小而制造一个工具全空或开关写了不生效的中间版本。

## 10. 每个切片的完成判据

每个提交必须同时满足：

1. Red 在实现前确实失败；
2. owner单包 Green；
3. Host 与 CLI 至少各一条真实 catalog Wire；
4. disabled、revoked、generation更新与 registry缺席均 fail-closed；
5. 手工变异能杀死该切片的关键旁路；
6. `rg` 证明删除清单归零；
7. 最后运行 Memory、plugin-runtime、Host、CLI、plugin-acceptance 的测试/typecheck/lint/coverage，并按仓库规则
   记录变异红灯数量后逐字节恢复。

最容易出现的假绿有三种：

- 测试直接调用 `memoryToolExtension()`，绕过 filesystem catalog；
- 只断言工具名存在，不执行写→搜或 organizer transport；
- 测试 support helper默默给所有无 registry Host塞回 Memory。三种都必须由 package boundary和真实Wire同时挡住。
