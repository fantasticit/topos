# External Agent CLI 下一迁移切片诊断

> 日期：2026-10-05
> 分支：`feat/unified-plugin-boundary`
> 范围：只诊断 `@topos/cli` 的 External Agent 主运行物化与生命周期旁路；不改生产代码、
> 不更新 `tasks.md` / `migration-ledger.md`、不提交。
> 基线说明：工作树已有 Artifact、Memory 与 CLI 工具展示并行改动；本诊断按当前工作树事实追链，
> 建议切片不触碰这些并行修改文件。`migration-ledger.md` 当前权威计数仍为
> `C/H/A/L/D = 0/70/5/27/1`，本文不把尚未实施的删除写成完成。

## 1. 结论

下一刀应只迁 **CLI 普通主模型运行里的手动物化旁路**，不碰 `topos run --agent` 的固定外部会话，
也不碰 Host/App/Desktop：

1. 让 External Agent 的既有四层 lifecycle 在 CLI 没有 Host 专用 runtime port 时，先登记 user →
   workspace → session → run 的所有权记录；
2. 由插件自己的新增 `run` contribution 在 attach 阶段，使用已经存在的
   `PluginRunAttachmentContext.environment` 与 `RunContext` 惰性创建一次 user 级
   `createStandaloneExternalRuntime()`；
3. 让插件自己的 AgentExtension 从 `RunContext + AgentConfig.ask` 推导工具运行参数，让自己的 Work
   executor provider 在 `ready` 阶段绑定规范 `WorkStore` 与 CLI 工作事件出口；
4. CLI 删除 `withCliExternalAgent()` / `bindCliExternalAgent()`，普通运行只执行通用 catalog、四层 scope、
   run attachment 与 consumed-slot 流水线；
5. 提示词改用 catalog 自动生成的 `plugin.topos_plugin_external_agent` 标志，不再由 CLI 为 owner 手工赋
   `externalAgent`。

这是一份可独立提交的纵切：它删掉 CLI 主运行的一整条领域装配路径，同时保持现有
`external-run.ts` / `external-session.ts` / `external-runtime.ts` 供 `--agent` 固定会话继续使用。它不会把
External Agent 整行关闭；实施后 ledger 仍必须保持“待迁出”。

## 2. 根因调查

### 2.1 症状不是“CLI 有几个 import”，而是 catalog 后又静态复活一次插件

普通 `topos run` / REPL 每轮的真实链是：

```text
run.ts / repl-session.ts
  → createAgentRunBody() / createTurnRunBody()
    → captureTurnPluginGeneration()
    → capabilitiesOf()
      → materializePluginRunContributions()
      → materializeAgentContributions()
    → openCliPluginRunScope()
      → external lifecycle openRun()
         当前 CLI user scope 没有 external-agent.runtime，runtimeFor(run) 仍为空
    → withCliExternalAgent()                         ← CLI 专用旁路
      → capabilityEnabled(TOPOS_EXTERNAL_AGENT)
      → cliExternalRuntime()
      → 手拼 ExternalToolsOptions
      → 手改 promptContext.flags.externalAgent
      → 再追加一份 externalAgentExtension(() => runtime)
    → activatePluginRunContributions()
      → Work owner 聚合 consumed-slot
    → bindCliExternalAgent()                        ← 第二段 CLI 专用旁路
      → 反读 WorkConfig.executorAccess
      → workStoreFor()
      → runtime.useWorkStore() + runtime.emitWork()
    → createAgent()
```

`packages/topos-cli/src/commands/runtime-run-body.ts:173-187` 先打开通用 run scope，紧接着在
`181-187` 调 `withCliExternalAgent()`；`226-239` 完成通用 run attachment 后，`241` 又调
`bindCliExternalAgent()`。因此 catalog 路径并非 External Agent 的唯一真相。

`packages/topos-cli/src/commands/external-wiring.ts` 把插件所有权完整重建了一次：

- `13-61` 解释 Work 是否存在、环境开关、提示词标志、运行时缓存、授权、会话/工作区/项目字段与
  AgentExtension；
- `65-106` 解释 executor 是否登记、规范 WorkStore、事件 sink、AbortSignal 与释放顺序。

这不是组合根“提供平台事实”，而是组合根在解释一个具体插件如何运行。它违反
`specs/plugin-host-runtime/spec.md` 的“运行事实由插件 owner 解释”，也正是
`tasks.md` 7.11 已明确留下的“CLI run/session binder 与手动物化路径”。

### 2.2 为什么现有 owner lifecycle 在 Host 有效、在 CLI 无效

`packages/topos-plugin-external-agent/src/plugin-lifecycle.ts:53-71` 只有取得 Host 注入的
`external-agent.runtime` 才创建 user runtime；拿不到就直接返回空 resource。CLI 的
`packages/topos-cli/src/commands/plugin-data-scopes.ts:20-64` 对 user/workspace/session 传的都是空 platform
capability，只有 run scope 在 `87-89` 提供 `run.context`。结果是：

- Host：`lifecycle.runtimeFor(run)` 有值，catalog 注册的 AgentExtension / Work provider 可以工作；
- CLI：`lifecycle.runtimeFor(run)` 永远无值，catalog 中同一批贡献被激活却无法取得 runtime；
- 为掩盖这个断口，CLI 又维护 `external-runtime.ts` 缓存，并静态追加第二份 AgentExtension/binder。

单一根因是：**CLI 没让 owner lifecycle 持有 standalone runtime，于是组合根为同一插件另建了 runtime、
配置物化和 Work 绑定三件套。** 修 `external-wiring.ts` 的局部条件不能改变所有权；必须让 owner lifecycle
在 CLI 部署形态下也成为唯一 runtime 来源。

### 2.3 现有原语已经够用，不需要新增单插件平台接口

这个切片不应新建 `external-runtime` 通用 facade，也不应把 `ExternalToolsOptions` 搬进 node-api。现有原语
已覆盖全部需要：

| 需要                            | 已有原语                                     | owner 如何使用                                               |
| ------------------------------- | -------------------------------------------- | ------------------------------------------------------------ |
| 本轮环境与 RunContext           | `PluginRunAttachmentContext.environment/run` | owner `run` contribution 在 attach 时惰性建 runtime          |
| user/workspace/session/run 寿命 | `PluginLifecycleContribution`                | lifecycle 保存所有权记录，user close 关闭 standalone runtime |
| 工具与拦截器                    | 现有 `agentExtensionContribution`            | 从 run/config 推导 CLI 缺省参数，不再等 CLI 注入口           |
| 工作执行体                      | 现有 `WORK_EXECUTOR_SLOT`                    | provider 在 `ready` 取得 runtime、规范 store 与事件 sink     |
| 启用/停用                       | manifest + `enabledCliPluginIds()`           | 未启用 owner 的 lifecycle/run/tool/slot 全部被同一快照裁掉   |
| 提示词开关                      | catalog 合成 `pluginPromptFlag(pluginId)`    | owner prompt frontmatter 使用合成标志                        |

因此不新增 core seam，不新增 node-api capability，不新增只被 External Agent 消费的公共接口。

## 3. 五平台与 owner 对账

### 3.1 `@topos/core`

Ledger 当前为 0。此切片不改 core；`RunContext`、`AgentConfig.ask`、workspace/session 打开函数与事件 sink
已经存在。把插件 runtime 或 DTO 提升进 core 会重新制造领域侵入，应明确禁止。

### 3.2 `@topos/host`

Ledger 当前为 70。Host 已经通过 owner lifecycle + consumed-slot 使用规范 WorkStore，但仍有
`external-agent.runtime`、facade、RPC、会话、队列和展示债。CLI 切片必须保留
`ExternalAgentHostRunPort` 的兼容读取与 Host 现有 runtime 分支，不能顺手改 Host；否则会与
`diagnostics/external-agent-host-boundary-next.md` 阶段 B--F 混成不可独立验证的大提交。

### 3.3 `@topos/app`

Ledger 当前为 5。App DTO、页面与 legacy v1 展示 fallback 不在本切片。普通 CLI 主运行改由 owner
materialize，不改变 App wire bytes，也不删除历史 fallback。

### 3.4 `@topos/cli`

Ledger 当前为 27。当前残留分为四族：

1. 普通主运行手动物化：`external-wiring.ts`、`runtime-run-body.ts`、普通运行收场处对
   `closeCliExternalRuntime()` 的调用；
2. 固定外部会话：`external-run.ts`、`external-session.ts`、`external-runtime.ts` 与 `args.ts` 的
   `--agent/--project/--authorize-external-task`；
3. 历史回放：`replay.ts` 对在线 External projector 的直接 import；
4. metadata/测试：依赖、Vitest alias、领域夹具与边界 allowlist。

本切片只关闭第 1 族。第 2、3、4 族仍在，所以不得删除 CLI 对 owner 包的依赖或 alias，也不得修改
ledger 状态为关闭。

### 3.5 `@topos/desktop`

Ledger 当前为 1，即 sidecar bundle 对具体 Node 入口的打包校验。此切片不碰发行 staging；CLI 行为通过
后，Desktop 仍由后续物理分发切片处理。

### 3.6 owner 包

`@topos/plugin-external-agent` 已经拥有：

- `createStandaloneExternalRuntime()`：CLI 所需 service/recovery/session pool/authorization/audit/profile
  query/清理顺序；
- `createExternalPluginLifecycle()`：Host 四层 runtime 与 run → runtime 查找；
- `externalAgentExtension()`：六工具、收件箱准备与每步拦截器；
- `createExternalAgentWorkExecutorProvider()`：规范 WorkStore 租约；
- manifest tool/prompt/event/interceptor/lifecycle/consumed-slot 声明。

缺的不是新实现，而是把 standalone runtime 接回这组 owner contribution，并删掉 CLI 重复物化。

## 4. 最小迁移切片

### 4.1 owner 侧文件与符号

1. `packages/topos-plugin-external-agent/src/plugin-lifecycle.ts`
   - 把 user/workspace/session 记录改为即使 Host port 缺席也存在；runtime 字段允许惰性填入；
   - 新增插件内部 `ensureRuntime(run, environment)`：Host 已有 runtime 时复用；CLI 时用
     `createStandaloneExternalRuntime()` 创建一次 user 级 runtime；
   - CLI standalone 的 workspace/session opener 直接使用 core 的通用
     `openWorkspaceContext/openSessionContext`；这两层仅服务插件自己的任务日志与会话池，不复制 CLI
     prompt 装配；
   - user close 关闭惰性 runtime；workspace/session close 只在 runtime 支持对应细粒度关闭时转发；
   - run scope 只保存/撤销 run → user state，不在每轮关闭 user runtime。
2. 新建 `packages/topos-plugin-external-agent/src/run-contribution.ts`
   - 使用现有 `runContribution()`；`materialize()` 返回空私有投影；
   - `attach(context)` 调 `lifecycle.ensureRuntime(context.run, context.environment)`；
   - attachment close 不关闭 user runtime，真正 run lease 由 lifecycle run scope 回收。
3. `packages/topos-plugin-external-agent/src/plugin.ts` 与 owner `package.json`
   - manifest 声明并 registrar 注册该 `run` contribution；
   - 不引入新公共 contribution kind，也不改变现有工具/event id。
4. `packages/topos-plugin-external-agent/src/runtime.ts`
   - 保留 Host 现有 `ExternalAgentHostRunPort` 兼容分支；
   - Host port 缺席时，从 `run.session`、workspace root、`config.ask` 与 run signal 构造 owner 默认
     `ExternalToolsOptions`；session id 由 owner 自己生成；
   - runtime/user/workspace 不匹配仍 fail closed。
5. `packages/topos-plugin-external-agent/src/work-executor.ts`
   - provider `create()` 不因 attach 顺序暂时看不到 runtime 就永久返回空 executor；先登记 owner 内部惰性
     executor，`ready()` 时再解析本轮 runtime；
   - `ready()` 同时租用 `workStoreFor(run, finalConfig)`；若 runtime 提供 CLI standalone 的
     `emitWork()`，再绑定 `finalConfig.events`；
   - `dispose()` 逆序、幂等释放事件 sink 与 WorkStore；Host runtime 没有 `emitWork()` 时行为不变。
6. `packages/topos-plugin-external-agent/prompts/75-external-agent.md`
   - `when` 改成 catalog 自动生成的 `plugin.topos_plugin_external_agent`；不再要求 CLI 手写
     `externalAgent` 动态标志。

### 4.2 CLI 侧文件与符号

1. `packages/topos-cli/src/commands/runtime-run-body.ts`
   - 删除 `withCliExternalAgent` / `bindCliExternalAgent` import 与两次调用；
   - `baseConfig` 直接基于 `materialized.config`；其余通用 run scope/attachment 顺序不变。
2. 删除 `packages/topos-cli/src/commands/external-wiring.ts`。
3. `packages/topos-cli/src/commands/connect.ts`
   - 普通一次性运行收场改为关闭通用 `closeCliPluginDataScopes(runtime)`，再 dispose process；
   - 删除普通路径的 `closeCliExternalRuntime(runtime)`，owner user lifecycle 已负责自己的 runtime。
4. `packages/topos-cli/src/commands/repl-session.ts`
   - 保留既有 `closeCliPluginDataScopes(runtime)`；
   - 删除它之前那次专用 `closeCliExternalRuntime(runtime)`，防止同一 runtime 两套所有者收场。
5. 不改 `external-run.ts`、`external-session.ts`、`external-runtime.ts`：它们属于下一阶段固定外部会话迁移，
   本切片只保证普通主模型运行不再依赖它们。

### 4.3 为什么这是最小边界，而不是半截重构

- 再小：只把 `withCliExternalAgent()` 移到 owner 文件，CLI 仍直接调用，属于薄 wrapper 改名；
- 再小：只删 `bindCliExternalAgent()`，CLI standalone runtime 会退回自建 WorkStore，真实工作树与事件帧
  不再同源；
- 再大：连 `--agent` 固定会话、回放和 Host facade 一起迁，会同时引入 CLI session engine、Host
  session-input 与 presentation 的不同裁决，无法独立 Red/Green；
- 本切片恰好以“普通 catalog run 只有一条 owner 物化路径”为可观察完成条件，且保留固定会话旧路。

## 5. Red → Green → Refactor → Wire

### 5.1 Red

owner 包先加失败用例：

1. lifecycle 在没有 `external-agent.runtime` platform port 的 CLI 形态下，两个 run 共用同一个 user runtime；
   run close 不关 runtime，user close 只关一次；
2. owner run attachment 使用注入 environment 创建 runtime；创建失败时 attachment 失败并由通用 attachment
   rollback 收场，不产生半登记 runtime；
3. `externalAgentExtension()` 在没有 Host 私有配置口袋时，仍从真实 run/config 装出六工具；用户、工作区、
   会话不匹配仍整块拒绝；
4. Work provider 即使 `create()` 发生在 owner run attachment 之前，`ready()` 后也登记真实 executor、租用
   规范 store、绑定 CLI work sink，并在 dispose 时各释放一次；
5. prompt contribution 的合成 catalog flag 启用/停用与 owner generation 一致。

CLI/acceptance 再加失败纵切：

1. 真 Work + External Agent catalog 跑 `createTurnRunBody()`，模型能调用 `external_agent_dispatch`，进程启动；
2. 第一轮释放 run attachment 后任务继续，第二轮同一 session 收到持久结果；
3. `TOPOS_EXTERNAL_AGENT=0` 或 required Work owner 缺席时，不创建 runtime、不出现六工具、不装提示词；
4. 一次性 connector 与持续 REPL 收场都只经通用 data-scope user close 回收 owner runtime；
5. 源码门禁要求 `runtime-run-body.ts`、`connect.ts`、`repl-session.ts` 不再 import/call
   `external-wiring` 或在普通路径调用 `closeCliExternalRuntime`。

现有 `packages/topos-cli/test/commands/external-delegation.test.ts` 是最接近的 Wire，但它目前通过
`cliExternalRuntime()` 取得 CLI 旁路缓存并调用 `manager.wait()`，恰好把错误所有权写进测试。应改成只观察
真实进程标记、持久任务文档/结果与第二轮模型请求，不再取组合根 runtime 实例。

### 5.2 Green

只实现 §4：owner lifecycle + owner run attachment + owner extension/provider 适配，随后删除 CLI
`external-wiring.ts`。不迁固定外部会话，不改 Host facade，不动 App/desktop。

### 5.3 Refactor

- owner 内部抽一个最小 `ExternalRunRuntime` 形状，覆盖 extension/provider 真正需要的
  `manager/profiles/list/useWorkStore/emitWork?`；不得把它导出到 node-api；
- runtime 创建、run 查找、释放的所有状态留在 `createExternalPluginLifecycle()` activation 闭包；
- Host 专用 port 只作为过渡输入保留，不让 CLI 引用；
- `createStandaloneExternalRuntime()` 仍是唯一 standalone 组装器，不复制 service/recovery/pool。

### 5.4 Wire

至少保留三条真实纵切：

1. CLI 一次性普通主运行：catalog → lifecycle/run attachment → 六工具 → provider 进程；
2. CLI 持续会话两轮：首轮任务跨 run 存活，第二轮交付结果，退出后 user close 回收；
3. 禁用/缺依赖：同一 catalog 在 deployment policy 裁掉 owner 后，工具、提示词、executor 与 runtime 一起
   消失，不能回退静态路径。

owner 单测只守生命周期和推导规则，真正“组合根不再手工物化”的结论由 CLI/acceptance 真 catalog Wire
负责，不能用手工构造 `AgentConfig.extensions[topos.external-agent]` 冒充。

## 6. 手工变异检验

每项变异一次只改一处，记录红数，随后用 `diff + shasum` 逐字节还原：

| 变异                                       | 必须被哪条用例杀死                           |
| ------------------------------------------ | -------------------------------------------- |
| 删除 owner `run` 注册                      | CLI 真 catalog Wire 工具/进程纵切红          |
| `ensureRuntime()` 每轮都新建 runtime       | 两轮共享/结果投递与 user 单次关闭用例红      |
| owner extension 恢复“Host 配置口袋必填”    | CLI 六工具 Wire 红，Host 回归仍绿            |
| provider `ready()` 不调用 `useWorkStore()` | 规范工作项存储与 executor Wire 红            |
| provider 不绑定/不释放 `emitWork()`        | CLI `work.delta`/收场资源账用例红            |
| prompt `when` 改回 `externalAgent`         | catalog flag/提示词启停纵切红                |
| CLI 恢复追加 `externalAgentExtension()`    | 平台源码门禁红；工具重复安装也应 fail closed |
| connector 不关闭 plugin user scope         | runtime/supervisor 单次回收用例红            |

变异不能靠 `toBeDefined()` 或静态文案断言杀死；必须观察工具集合、进程启动/终止、持久结果、事件帧或
作用域关闭计数。

## 7. 删除清单

### 7.1 本切片应删除

- `packages/topos-cli/src/commands/external-wiring.ts`；
- `packages/topos-cli/test/commands/external-wiring-disabled.test.ts`（由真 catalog 禁用 Wire 取代）；
- `runtime-run-body.ts` 的 `withCliExternalAgent` / `bindCliExternalAgent` import 与调用；
- `connect.ts`、`repl-session.ts` 普通主运行路径的 `closeCliExternalRuntime` import/call；
- CLI capability-wiring 元断言中把 `externalAgent` 列作组合根直接读取门闩的兼容项。

### 7.2 本切片明确不删除

- `external-run.ts`、`external-session.ts`、`external-runtime.ts` 与固定会话测试；
- `args.ts` 的 `--agent` / `--project` / `--authorize-external-task`；
- `replay.ts` 的在线 projector 兼容路径；
- CLI 的 owner package 依赖与 Vitest alias；
- Host `external-agent.runtime` / facade / RPC / session / queue / presentation；
- App 页面、DTO、legacy 展示 fallback；
- Desktop sidecar bundle 具体包校验。

这些未删除项必须继续记在 ledger，不能被本切片的“普通运行单轨”描述遮蔽。

## 8. 风险与防线

| 风险                                 | 失败形态                                            | 防线                                                                                                  |
| ------------------------------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Work attach 早于 External run attach | provider 在 `create()` 永久返回空 executor          | provider 登记惰性 executor，`ready()` 才解析 runtime；专门测反序                                      |
| runtime 错挂 run 寿命                | 首轮结束即掐掉仍在跑的任务                          | runtime 归 user record；run close 只删 lease                                                          |
| runtime 泄漏                         | 一次性 CLI 退出后子进程仍活                         | `connect.ts` 补通用 user scope close；supervisor 计数 Wire                                            |
| 双重关闭                             | REPL 退出同时由专用缓存与 lifecycle 关同一资源      | 普通路径删除 `closeCliExternalRuntime`；固定 `--agent` 路保留                                         |
| Host 行为回归                        | fallback 覆盖 Host 的 createSession/展示接线        | extension 明确“Host port 优先、CLI owner 默认兜底”；Host 既有 Wire 全跑                               |
| 提示词与工具分叉                     | 工具有、提示词节没进，且不报错                      | 使用 catalog 合成 flag；启用/停用 Wire 同时观察工具与 prompt 选择事实                                 |
| 显式测试反向固化旧缓存               | 新路径实际正确但测试仍调用 `cliExternalRuntime()`   | 重写 Wire 只观察持久事实与进程标记，不取得 runtime 实例                                               |
| 并行改动冲突                         | Artifact/Memory/CLI presentation 未提交 diff 被覆盖 | 本切片不碰 `runtime-plugin-wiring.ts`、`runtime-capabilities.ts`、`render/**`、`view/**` 及其当前测试 |

## 9. 依赖顺序

```text
当前 Work owner consumed-slot + ready 租约（已完成）
  ↓
本切片：CLI 普通主运行 owner lifecycle/run/slot 单轨
  ├─→ 后续：固定 `--agent` run/session 入口迁入 owner 可发现 surface/通用会话仲裁
  ├─→ 后续：CLI replay 改用持久 materialization，不再 import 在线 projector
  └─→ 后续：CLI metadata/依赖/alias/测试夹具归零

Host 阶段 B--D（可在不同文件上推进，但 owner lifecycle 热点需串行）
  ↓
Host 阶段 E（硬依赖 3.8a/3.8b/3.11a/4.6b/Artifact 7.1）
  ↓
五平台 0/0/0/0/0 + 删包/空 catalog/发行 Wire
```

本切片与当前 Artifact/Memory/CLI presentation 工作在文件层不重叠；唯一潜在共享热点是 owner
`package.json` 的 manifest `runs` 声明。实施前必须先对账该文件当前未提交 diff，只追加 External Agent
自己的 run declaration，不得覆盖依赖批次变更。

## 10. 当前验证状态

本次只完成静态调用链、现有测试与 OpenSpec 裁决对账，没有实施上述代码，也没有执行变异。
尝试运行现有 CLI `external-wiring-disabled` 与 `external-delegation` 基线时，工作树没有本地
`node_modules/vitest`，workspace pnpm 在非 TTY 下因检测到需移除 modules 目录而以
`ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY` 退出；没有据此声称测试通过或失败。实施者应在依赖状态
稳定后先跑 Red，再进入 Green。

## 11. 后续实施结果

本诊断提出的普通 CLI 纵切已在同一迁移批次落地；上节保留的是实施前的基线事实，不再代表当前源码状态。

- External Agent manifest 已声明 `run`，owner lifecycle 在 Host port 缺席时按 user scope 惰性建立
  standalone runtime；AgentExtension 与 Work executor 都从最终 `RunContext`、配置和规范 `WorkStore`
  取得依赖。
- CLI 已删除 `external-wiring.ts`、普通运行的手工 activation/binder、静态 prompt flag、专用数据作用域
  收场及无调用 runtime 缓存；显式 `run --agent` 固定会话与 replay 兼容边界保留。
- connector/REPL 采用全层聚合收场：session、workspace、user、core context 与 process runtime 前层失败不
  阻断后层，主错误与清理错误同时保留；同步创建失败可重试，ready 与 rollback close 双失败不互相覆盖。
- 独立 Acceptance 从真实发行 catalog 启动普通 CLI 外部进程并验证跨运行结果；停用 owner 时工具和 runtime
  同时缺席。
- CLI 所有权门禁精确限制 owner import/export，并从 `cli.ts`、`index.ts` 计算静态 import、barrel export 与
  动态 `import()` 的传递可达闭包；非字面量动态 import fail-closed。中性 barrel 与两跳 dynamic relay
  变异均使门禁变红，恢复后文件哈希逐字节一致。

最终复扫为 `C/H/A/L/D = 0/70/5/23/1`。External Agent 仍是“待迁出”：Host runtime/RPC/队列/会话、
App 页面与 DTO、显式 `run --agent`/replay 兼容边界、Desktop 产物和 legacy v1 展示尚未归零。
