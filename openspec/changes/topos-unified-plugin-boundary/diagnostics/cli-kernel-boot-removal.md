# K6：CLI `toposKernel` 第二轨删除诊断

> 审计基线：`a886e7bc`（K4-G6 之后）。本文只裁定 CLI 组合根的删除顺序，不修改实现，
> 不代表 Host、Core、App 或 8.5 已完成。

## 1. 结论

CLI 的新 `toposPlugin` 主干已经具备一份进程级 filesystem runtime 与一份统一 generation
投影，但旧 `toposKernel` 仍在两个真实入口各启动一次：一次性运行走 `connect.ts`，持续会话走
`repl-session.ts`。旧轨随后把 tools、experts、prompts、slash commands 再并入新 generation 的同名
消费面。两轨不是兼容读取，而是同时可执行 owner 代码、同时给模型供货。

K6 可以在 CLI 内独立删除这条第二轨，但有两个前置条件：

1. **K3 的 installed approval/management transaction 必须先落到 CLI 当前使用的 filesystem runtime。**
   当前 `<home>/plugins` 下只有 `toposKernel` 包能通过终端即时确认后执行；新 installed
   `toposPlugin` 缺完整 approve → enable → revoke/remove 用户路径。现在直接删旧轨，会把旧入口安全地变成
   零执行，但也会让 installed 插件没有可用准入路径。这不是继续保留双执行轨的理由，却是发布 K6 前必须
   明说并补齐的产品能力依赖。
2. **正在进行的 CLI process 切片先合并。** `cli.ts` 是 filesystem runtime 唯一启动点，也是 process
   生命周期/撤销的所有者；K6 的 sentinel 与正向纵切必须基于它的最终接口写，不能与另一片各造一次启动。

K4-G1～G6 已满足 K6 的消费投影前置：prompt/command、expert、event/interceptor、tool/run/input-transform
都能从同一 `CliPluginGeneration` 读取。因此 K6 不需要再造 registry、adapter 或第二个 generation 类型。

## 2. 当前两条生产调用图

### 2.1 新主干（保留）

```text
runCli
  -> startFilesystemPluginRuntimeHost({ bundledRoot?, installedRoot })
  -> migrations / activation / PluginContributionRegistry
  -> captureCliPluginGeneration(registry, enabled owners)
  -> top-level CLI command / usage / dispatch
  -> connect 或 openReplSession
  -> workspace / session / run 复用同一 generation
  -> prompt + command + expert + event/interceptor + execution facade
  -> plugins.revoke()
```

以下名字含 `legacy`，但属于新主干的冻结兼容协议，**不能随 K6 删除**：

- `dispatchLegacyPluginCliCompatibility`；
- `createLegacyPluginSessionHost`；
- manifest 的 `legacyCliCompatibilities` contribution；
- `modelPortsOf` 中 model slot 的 `slots.legacy` facade。

它们都由受信 `toposPlugin` owner/generation 约束，不是 `toposKernel` loader。

### 2.2 旧第二轨（删除）

一次性运行：

```text
runCli -> dispatch -> createInProcessConnector
  -> openProcess
  -> bootCliKernelPlugins
     -> createKernelPluginRegistry
     -> bootKernelPlugins
     -> <home>/users/plugin-trust.json
     -> import toposKernel.entry / activate(registry)
  -> CliKernelPluginContributions
  -> createAgentRunBody
     -> pluginTools / pluginExperts / pluginPromptFlags / pluginPromptDirs
```

持续会话：

```text
runCli -> dispatch -> replMode -> openReplSession
  -> openProcess
  -> bootCliKernelPlugins
  -> CliKernelPluginContributions
  -> workspace prompt dirs/flags
  -> legacy slash command sources
  -> every turn: tools / experts / flags
```

旧轨还在进程全局注册 Core model-visible projector/interceptor。即使它的工具没有并进
`AgentConfig`，一次 `bootCliKernelPlugins()` 已经足以改变整个进程的历史投影语义；因此不能把它降级为
“只保留旧事件兼容”。历史兼容必须走 R1～R4 的受信 receipt/materializer 管线。

## 3. 可删除面：逐文件裁决

### 3.1 整文件删除

| 文件                              | 删除理由                                                                    | 前置                                            |
| --------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| `src/commands/runtime-plugins.ts` | 旧 discovery/trust/import/registrar 的 CLI adapter 全部只服务 `toposKernel` | 新主干正向 Wire 与 sentinel 先 Red              |
| `src/commands/plugin-trust.ts`    | 只渲染旧 `KernelPluginRegistrations` 七档确认卡并写旧 trust ledger          | K3 的新 manifest 权限/approval CLI 另有真实入口 |

`plugin-trust.ts` 不应“改名复用”。旧卡批准的是七档自报 registers 与同进程任意代码；新批准事实必须绑定
新 manifest、digest、来源、权限与 generation。复用旧 request 类型会把两种授权语义混成一张票。

### 3.2 删除旧调用与 DTO

| 文件                                    | 精确删除                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/commands/runtime.ts`               | `bootCliKernelPlugins`、`CliKernelPluginContributions`、`KernelPluginBootDeps` 转出与旧文件说明                                                                                             |
| `src/commands/connect.ts`               | `bootCliKernelPlugins` 调用；`pluginTrust`/`onPluginNotice` deps；`plugins.*` 四项向 run body 的注入                                                                                        |
| `src/commands/repl-session.ts`          | 旧 boot；`CliKernelPluginContributions`；`pluginCommandSourcesOf` 适配；旧 tools/experts/prompt 注入。`pluginCommandsFor` 只保留 generation 的 app-action sources 与 workspace reservations |
| `src/commands/runtime-options.ts`       | `pluginTools`、`pluginExperts`、`pluginPromptFlags`、`pluginPromptDirs` 与 Core legacy contribution 类型 import                                                                             |
| `src/commands/runtime-run-body.ts`      | `openWorkspace` 的旧 prompt dirs/flags 透传；统一 generation 透传与 guard 保留                                                                                                              |
| `src/commands/runtime-scopes.ts`        | `WorkspaceOptions.pluginPromptDirs/pluginPromptFlags` 及其 merge；generation prompt projection 保留                                                                                         |
| `src/commands/runtime-capabilities.ts`  | `options.pluginExperts/pluginTools/pluginPromptFlags` 三条旧输入；generation experts/execution 保留                                                                                         |
| `src/commands/expert-team.ts`           | `KernelPluginExpertContribution` 参数与 overlay；保留 builtin/workspace + generation expert source                                                                                          |
| `src/commands/runtime-plugin-wiring.ts` | `pluginTools`、`pluginPromptFlags` 参数及两段 merge；tools/interceptors/prompts 只留 generation facade                                                                                      |

### 3.3 保留但改注释/测试语义

- `RunCommandDeps.pluginCommands` 是嵌入方自带 `openSession` 的通用测试/嵌入 seam，不必因旧 boot 删除；其注释
  不得再宣称来源是 `bootCliKernelPlugins`。
- `catalog-plugin-contributions.ts` 操作的是新 `PluginContributionRegistry`，不是旧 kernel registry；可在后续
  清理重复 helper，但不属于 K6 blocker。
- `pluginGeneration`、`pluginContributions`、`plugin-data-scopes.ts`、extension slot access 都属于新主干，保留。
- `@topos/plugin-artifact` 在 CLI renderer 的 badge/headline import 是表现层消费，不是插件装配，K6 不删。

## 4. “按插件硬编码装配”审计

删除旧轨后，CLI 仍有一处具体插件装配：

```text
runtime-capabilities.ts -> teamSuiteOf(...)
runtime-plugin-wiring.ts -> extensions[TEAM_CONFIG_KEY] = TeamRuntimeConfig
expert-team.ts -> @topos/plugin-team/node 的 team source
```

这不是 `toposKernel` 遗留，而是组合根把宿主选择的 `TOPOS_TEAM` 与工作区 team 资产解析成插件配置口袋。
`@topos/plugin-team` 的新 `run` contribution 只负责基于既有 `extensions[TEAM_CONFIG_KEY]` 投影提示词，不能凭空
取得 team 名、章程、专家来源或宿主环境。因此 K6 **不能直接删这三处**，否则团队工具仍会注册，但运行配置
永远没有 team 身份，形成“工具存在、能力恒空”的静默回归。

要消除这处包名硬编码，需要先增加一个通用、owner-bound 的宿主配置输入（例如 manifest-declared run config
slot 或 control/materialization request），让 team owner 自己读取 `TOPOS_TEAM` 对应的通用值并物化
`TeamRuntimeConfig`。在此之前：

- K6 只删除旧动态 kernel rail；
- `TEAM_CONFIG_KEY` 这处记为后续组合根去硬编码分片；
- 禁止为了 K6 把 `team` 字面量搬进 plugin-runtime；那会把领域概念污染通用 runtime。

另有两项表面像“legacy”但不是具体插件硬编码：

- `PLUGIN_MODEL_BINDINGS_CONFIG_KEY` 与 `PLUGIN_EXTENSION_SLOTS_CONFIG_KEY` 是 plugin-node-api 的通用协议键；
- `runtimeEnvironment()` 按 manifest 的 `capability.environmentKey` 泛化处理，没有插件 id 白名单。

## 5. 测试迁移矩阵

### 5.1 删除或整体重写的旧轨测试

| 测试                                                    | 当前证明                                           | K6 处置                                                                             |
| ------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `test/commands/kernel-plugin-wiring.test.ts`            | 旧包确认、账本、tool、REPL、全局 projector、非 TTY | 删除旧正向断言；改为 `toposKernel` sentinel 在 run/REPL/help 全入口零 import        |
| `test/commands/plugin-prompt-wiring.test.ts`            | 旧 manifest prompt 进入 run/REPL、旧 id 冲突       | 用真实 `toposPlugin` catalog 重写正向 prompt Wire；冲突由新 generation 裁决         |
| `test/commands/plugin-command-wiring.test.ts`           | 旧 slash command source 与新 reservation 混合      | 全部改成新 app-action contribution；保留 reservation/真实模型输入断言               |
| `test/commands/plugin-trust.test.ts`                    | 旧七档 trust card/readline                         | 随旧 UI 删除；K3 新 approval 命令在自己的测试中覆盖权限/digest/revoke               |
| `test/commands/runtime-entry.test.ts`                   | 强制旧 boot/type 从 runtime 转出                   | 反转为禁止旧 symbol/file 回流                                                       |
| `test/commands/run-plugin-commands.test.ts`             | 通用 command seam                                  | 保留行为，只改旧 boot 来源说明                                                      |
| Acceptance `test/cli/kernel-plugin-expert-wire.test.ts` | 旧 expert 批准/拒绝                                | 用真实 catalog expert contribution 重写；拒绝语义改由 K3 approval/disabled 状态覆盖 |

### 5.2 必须补强的新主干证据

1. **生产目录正向纵切**：一个 synthetic `toposPlugin` 同时贡献 tool、prompt、expert、app-action、event、
   interceptor；run 与 REPL 从 `TOPOS_PLUGIN_CATALOG_ROOT` 启动，每个面只出现一次。
2. **下一生命周期切代**：run-1 固定 N；registry reconcile 后 run-2/新 REPL 才见 N+1。在飞 run 不热读。
3. **空目录真空**：catalog 空时各面为空，不读取 `<home>/plugins` 中旧包补位。
4. **旧包 sentinel**：`toposKernel.entry` 顶层若执行就写文件/抛独特码；`--help`、top-level plugin
   command、一次性 run、REPL 均断言零执行。
5. **结构门禁**：CLI production source 禁止
   `bootCliKernelPlugins|bootKernelPlugins|createKernelPluginRegistry|KernelPluginRegistry|toposKernel`，并禁止
   `runtime-plugins.ts`/`plugin-trust.ts` 回流。fixture 中 sentinel 字面量只允许在明确测试 allowlist。
6. **新 adapter 区分力**：逐面临时切断 generation facade 后正向 Wire 必须红，防止测试被旧 loader 顶绿。

现有 `plugin-cli-wire.test.ts` 已证明真实 catalog 的 top-level CLI command 与 legacy CLI compatibility；
`plugin-runtime-wire.test.ts` 已证明 filesystem runtime 激活/撤销、部署开关和部分 tool/lifecycle，但其中工具
正向用例仍直接注入 registry，不能单独承担 K6 的生产目录 Wire。

## 6. 最小实施分片与依赖顺序

### K6-R0：门禁先行（只改测试）

- 新增 `toposKernel` executable sentinel，覆盖 help/run/REPL/top-level dispatch；当前应 Red。
- 新增 production-source AST/引用门禁；当前命中旧文件、两处 boot 与转出。
- 把 prompt/command/expert 正向 fixture 改成 `toposPlugin` catalog，先证明新主干不靠旧轨。

依赖：K4-G6；若 CLI process 切片尚未合并，sentinel 的进程入口测试等它合并后再落文件，避免双改
`cli.ts` fixture wiring。

### K6-G1：停止执行旧轨

- 从 `connect.ts` 与 `repl-session.ts` 删除两次 boot；
- 删除旧 DTO 在 run/workspace/capabilities/wiring 的整条透传；
- 保留统一 generation 与新 legacy-CLI compatibility；
- 运行正向纵切、空闭集、sentinel 与 generation drift 用例。

这是最小可独立提交的**行为切流**。不要在同一提交删除 Core API，因为 Host 仍在使用。

### K6-G2：删除 CLI 旧文件与出口

- 删除 `runtime-plugins.ts`、`plugin-trust.ts`；
- 删除 `runtime.ts` 旧 export/type；
- 删除/重写旧测试，补 AST/package boundary 门禁；
- 清理 `package.json` 中因旧类型/测试而残留的依赖（以 `pnpm --filter @topos/cli lint/typecheck/build`
  和 dependency audit 为准，不凭肉眼删）。

G2 可与 G1 合并，但分开更利于判断“行为已切流”与“死代码已删除”；两者都完成才算 CLI K6 完成。

### K6-G3：新 installed 管理闭环（依赖 K3/process）

- 终端 approve/enable/disable/revoke/remove 只调用 K3 通用管理端口；
- UI 只展示新 manifest 权限与 digest-bound grant，不复用旧七档 card；
- 命令返回前等待 reconcile，下一 generation 才对新 run 可见。

如果 K3/process 已由并行分片完成，G3 应在 G1 前合并；否则可以先提交 G1/G2 的旧包零执行安全切流，
但发布说明必须明确 installed 插件暂不可启用，不能暗中恢复旧 loader 兜底。

### 后续去硬编码分片（不属于 K6）

- 为 host-provided plugin config 建立通用 owner-bound 输入；
- team owner 自己物化 `TeamRuntimeConfig` 后，再删 CLI 对 `@topos/plugin-team` 的装配 import；
- Host 同面一起迁移，避免两个组合根再次形成不同协议。

## 7. 变异清单

K6 实施至少做以下五项短暂变异：

1. 恢复 `connect.ts` 的旧 boot：sentinel run 红；
2. 恢复 `repl-session.ts` 的旧 boot：sentinel REPL 红；
3. 把空 generation 的 tools/prompts/commands 任一面回退到旧贡献：空闭集红；
4. 在同一 run 重新 capture live registry：generation drift/同代用例红；
5. 移除新 generation 的某一真实 adapter：synthetic 多面纵切对应面红。

另做一项结构变异：恢复 `runtime.ts` 的旧 export，AST/package boundary 门禁红。所有变异逐字节还原并复核
SHA-256，不提交变异体。

## 8. K6 终止判据

只有同时满足以下条件，才能宣布“CLI K6 完成”：

- CLI production source 对旧 boot/registry/trust UI/DTO 引用归零；
- `<home>/plugins` 中可执行 `toposKernel` sentinel 在所有 CLI 入口零 import；
- 新 filesystem runtime 是唯一 owner 代码执行入口，run/workspace/REPL 各只消费一份 generation；
- 新 catalog 的 tool/prompt/expert/command/event/interceptor 正向 Wire 不依赖旧 adapter；
- installed 管理要么由 K3 闭环，要么明确处于 fail-closed 不可启用状态，绝不回退旧授权；
- CLI 全包 test/typecheck/lint/build 与相关 Acceptance 通过。

即使 K6 达标，也只能宣布 CLI 已删除第二轨。Host K5、App/K7、Core K8 和总任务 8.5 仍分别需要自己的
终止证据。
