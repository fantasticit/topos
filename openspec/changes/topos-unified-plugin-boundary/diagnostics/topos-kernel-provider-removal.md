# `toposKernel` provider 协议、wrapper registry 与兼容适配器删除诊断

> - 审计基线：`feat/unified-plugin-boundary` / `fffb99c7`，2026-10-06
> - 范围：`tasks.md` 8.5；只记录当前源码、测试和构建引用及可执行删除顺序
> - 排除：工作树中其他代理尚未提交的文件不作为完成证据

## 1. 结论

8.5 的标题把两类已经分叉的历史债务写在了一行，不能再把它们当成同一套机制：

1. **八个 provider 的真实运行路径已经迁完。** 六个 MCP connector 与两个 assistant-channel
   provider 都以 `toposPlugin.runtime.entry = dist/plugin.js` 激活，通过 `consumed-slot` 把 provider
   值交给槽 owner。平台生产源码不 import 这八个具体包；发行清单是唯一允许枚举它们的位置。
2. **provider 包根仍保留死的兼容注册壳。** 八包 `src/index.ts` 都还导出
   `activate(registry)`；六个接收 `McpConnectorRegistry.addMcpConnector`，两个接收
   `ConnectorProviderRegistry.addConnectorProvider`。仓内没有生产调用方，只有四个 connector 单测
   直接调用其中一部分。由于 `tsc` 编译整个 `src` 且 package root export 指向 `dist/index.js`，这些壳仍
   是发布 API 和构建产物，不能说“没有消费者所以已删除”。
3. **Host provider wrapper registry 已经物理消失。** Host 没有具体 provider 包名、id、依赖、alias 或
   `addMcpConnector/addConnectorProvider` 注册路径。不得为了删除兼容壳再造一层 Host registry。
4. **旧 `toposKernel` 仍是完整生产第二轨。** Core 仍拥有 manifest/parser/trust/discovery/loader/
   registrar；Host 仍用它给模型装 tools、prompts、experts、commands、event projectors 与 interceptors，
   并公开 `plugin.kernel.*`；CLI connect/REPL 仍二次 boot；App 仍维护旧插件页、DTO 与管理动作。

所以 8.5 现在仍是**未完成**。provider 兼容壳可以先独立删除，但只有旧第二轨的真实消费者、历史兼容和
构建引用全部收口后，才能勾选 8.5。

## 2. 当前运行图

### 2.1 已成为唯一 provider 运行路径的主干

```text
distribution/topos-plugin-bundles.json
  -> bundled plugin catalog
  -> plugin-runtime candidate / activation
  -> provider dist/plugin.js
  -> registrar.register('consumed-slot', owner slot, provider value)
  -> MCP / assistant-channels owner 从 extensionSlots 消费
```

六个 MCP provider 消费 `@topos/plugin-mcp.connectors`；wecom/weixin 消费
`@topos/plugin-assistant-channels.connectors`；feishu 同时消费两者。`@topos/plugin-mcp` 的
`createMcpConnectorRegistry()` 仍有真实内部职责：把 slot 值按 owner 注册、检查 id/command 冲突并服务
managed client。它不是 Host wrapper，也不能因为名字含 `Registry` 就整件删除。

`@topos/plugin-assistant-channels` 的 `ConnectorProvider`、`assertConnectorProvider`、
`createProviderAdapter` 同样有真实 runtime 消费；只有 `ConnectorProviderRegistry` 这一接口是旧
`activate(registry)` 壳专用。

### 2.2 仍在线的 `toposKernel` 第二轨

```text
<home>/plugins
  -> core discoverKernelPlugins / parseKernelPluginManifest
  -> <home>/users/plugin-trust.json
  -> bootKernelPlugins / createKernelPluginRegistry
  -> Host kernel-plugins.ts 或 CLI runtime-plugins.ts
  -> tools / prompts / experts / commands / projectors / interceptors
```

这条路与上面的 provider slot 主干没有调用关系。它扫描同一安装目录，但使用另一份 manifest、trust
ledger、enabled 语义和 registry。把 provider 兼容壳删掉不会关闭它；反过来，迁移 installed lifecycle
也不需要改八个 provider 的已完成 slot 设计。

## 3. 引用分类

### 3.1 仍有真实生产消费者

#### Core：旧协议和执行宿主

| 文件族                                                | 当前职责                                               | 删除前必须替代的事实                                           |
| ----------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| `src/plugin/{types,manifest}.ts`                      | `toposKernel` 与七档 `registers` parser/type           | `toposPlugin` parser 已存在；旧字段只保留明确拒收              |
| `src/plugin/trust.ts`                                 | v1 `plugin-trust.json` 与 digest verdict               | 统一 installed approval store；旧记录只迁审计事实，不继承授权  |
| `src/plugin/loader.ts`                                | trust gate、dynamic import、声明/注册差集              | plugin-runtime candidate/activation 的 trust gate 与对账       |
| `src/node/kernel-plugins.ts`                          | 旧目录发现、全树 digest、模块 import、Node trust store | unified installed discovery/staged object/approval             |
| `src/composition/kernel-plugins.ts`                   | registry、survey、boot、revoke                         | 两组合根只读 `PluginContributionRegistry` 与 lifecycle control |
| `src/composition/kernel-plugin-contrib.ts`            | prompt/event/interceptor 旧 adapter                    | 仍通用的校验迁到新 owner/runtime；旧 registrar adapter 删除    |
| `src/composition/{plugin-experts,expert-packages}.ts` | 叠加旧专家来源与包资产                                 | 改吃统一 contribution/catalog 形状                             |

`src/plugin/commands.ts` 的命令校验/冲突算法已有新 catalog 消费，不能随旧 loader 删除；
`pluginPromptFlag` 也被 plugin-runtime、Host 和 CLI 新路径消费。最终收口要把这些仍通用的纯原语保留在
合适入口或迁到插件 API，不能用目录级删除误伤新主干。

#### Host：运行、管理和资源全链

- `src/kernel-plugins.ts` 仍真实调用 `bootKernelPlugins()`，并维护 boot/reload 队列、loaded 集合、旧
  registrar 与跨轮贡献数组。
- `src/run-wiring.ts` 读取 `kernelPluginToolsOf`、`kernelPluginExpertsOf`、
  `kernelPluginPromptFlagsOf`；这些结果进入真实模型请求。
- `src/host-workspace-context.ts`、`workspace-creation.ts` 经 `workspacePromptDirs` 把旧提示词目录放入
  工作区。
- `src/plugin-run-preparation.ts`、`plugin-platform-context.ts`、`summon*.ts` 读取旧专家来源和 expert
  package。
- `src/plugin-command-rpc.ts` 读取旧 slash command；`src/control.ts` 公开
  `plugin.kernel.list/approve/revoke/remove/commands`。
- `src/kernel-trust.ts` 负责旧摘要审批、changed 判定、reload、revoke/remove；`main.ts` 把
  `confirmKernelPlugin` 注入 `HostOptions.pluginTrust`。
- `src/plugin-assets.ts` 每次请求重新 `surveyKernelPlugins()` 并按旧 `registers.ui`/trust ledger 授权
  `/plugin-asset/**`。

这些都不是“兼容代码没人走”。当前模型工具表、提示词、专家、斜杠命令、插件页和资源请求会实际触发
它们。

#### CLI：第二次 boot 与终端授信

- `commands/connect.ts`、`repl-session.ts` 调用 `bootCliKernelPlugins()`；
- `commands/runtime-plugins.ts` 创建旧 registrar、调用 core boot，并收集 tool/prompt/expert/command；
- `runtime-options.ts`、`runtime-scopes.ts`、`runtime-plugin-wiring.ts`、`expert-team.ts` 消费该结果；
- `commands/plugin-trust.ts` 展示旧七档 `registers` 并写旧 ledger。

因此 CLI 启动的新 filesystem runtime 尚未成为唯一来源；删除 `runtime-plugins.ts` 前必须把 connect/
REPL 的每个贡献面切到进程唯一 runtime snapshot。

#### App：第二套状态源

- `features/capabilities/{data,model,ui}/kernel-plugin*` 定义旧 listing、RPC client、Pane 和 remove UI；
- `plugin-slash-commands.ts` 读取 `plugin.kernel.commands`；
- `app/composition/{host-actions,host-commands,app-flows,live-state,AppPanes,AppWorkspace,
WorkspaceRoutes}.ts(x)` 保存并展示旧状态；
- `platform/host/contracts/capability-listings.ts` 仍有旧 DTO。

App 同时还消费新 `plugin.list` catalog，故当前确实存在两个插件列表和两个状态机，不是命名残留。

### 3.2 纯兼容适配器：可先独立删除

| 位置                                        | 兼容壳                                                          | 仓内生产消费者     | 构建影响                                                    |
| ------------------------------------------- | --------------------------------------------------------------- | ------------------ | ----------------------------------------------------------- |
| 六个 `topos-connector-*/src/index.ts`       | `activate(McpConnectorRegistry)` 调 `addMcpConnector`           | 0                  | 进入 `dist/index.js/.d.ts` 与 root export                   |
| wecom/weixin `src/index.ts`                 | `activate(ConnectorProviderRegistry)` 调 `addConnectorProvider` | 0                  | 进入 `dist/index.js/.d.ts` 与 root export                   |
| `plugin-mcp/src/connectors/types.ts`        | `McpConnectorRegistry.addMcpConnector` 接口                     | 只被上述六个壳引用 | 类型公开转出；真实 runtime 使用另一份 map registry 返回类型 |
| `plugin-assistant-channels/src/provider.ts` | `ConnectorProviderRegistry` 接口                                | 只被上述两个壳引用 | 被包根公开转出                                              |

provider 值本身不是兼容壳：`connector`、`wecomProvider`、`weixinProvider` 仍被各包 `src/plugin.ts`
注册进 consumed slot。实施时可以继续从 `index.ts` import 值，也可以移到中性内部文件；删除目标是旧
`activate(registry)` 行为和只服务它的 registry interface，不是 provider 对象。

部分 provider 单测仍直接调用兼容壳：canva、github、netease-mail、notion。它们应改为验证
`plugin.activate(PluginRegistrar)` 的真实 `consumed-slot` Wire；其他 provider 已有 `plugin-entry.test.ts`
样板。仅删这些测试会丢掉 provider 对象行为断言，应把对象字段/配置行为与 slot 注册拆开验证。

### 3.3 死代码：没有生产调用，测试把它维持成活的样子

- `topos-host/src/kernel-plugins.ts#kernelPluginPromptDirsOf` 只有
  `test/plugin-prompt-dirs.test.ts` 调用；真实工作区走 `workspacePromptDirs`。
- 同文件 `kernelPluginPromptDeferralsOf` 只有测试和注释引用；生产只在产生 deferral 时经
  `onPluginNotice` 即时输出，没有读取该数组的产品出口。

两者可作为独立小片删除，但它们不是 8.5 的主断点。删除时保留
`workspacePromptDirs` 和 `announceMissedPromptDirs` 的真实行为测试，不能把“删测试”当成迁移提示词路径。

### 3.4 负向兼容与历史证据：最终仍应保留

- `packages/topos-plugin-contract/src/manifest.ts` 明确拒绝 `toposKernel`，以及对应 manifest test，是新
  parser 的安全边界，不是旧协议复活。
- OpenSpec 历史设计与诊断允许保留旧名称。
- 最终可保留一个最小的旧 manifest 拒收 fixture；成功 fixture、生产构建产物和运行时 loader 不得保留。

因此最终门禁不能简单要求全仓 `rg toposKernel` 为零，必须使用精确 allowlist；但 production source、
package metadata 和可执行构建产物必须为零。

### 3.5 测试与构建引用

当前成功 fixture 仍广泛生成 `toposKernel`：

- Core：manifest、Node discovery/smoke、loader、composition registrar、expert overlay；
- Host：kernel wire/trust/revoke、prompt、command、summon/expert、single executor；
- CLI：tool/prompt/event/command/expert Wire；
- App：kernel trust、remove、slash command integration；
- Acceptance：CLI expert 与 Host expert package Wire。

这些用例包含仍需迁走的有效不变量：全树 digest/TOCTOU、未授信零 import、冲突双方拒绝、fabricated
string、撤权与 reload 竞态、相对路径边界、命令撞名、专家 shadow。实施者必须先把行为断言迁到统一
runtime，再删除旧 fixture。

构建/测试路由还显式保存旧文件名：

- `tools/app-module-test-targets.mjs`、`app-management-test-targets.mjs`；
- `tools/affected-test-targets.mjs`、`affected-test-scope.mjs`、`affected-tests.mjs` 及自身测试；
- Core `src/index.ts`、`composition/index.ts`、`plugin/index.ts` 的旧 public exports；
- 八个 provider package root export 生成的 `dist/index.js/.d.ts`。

删除源码后必须同提交更新这些路由与 export surface；否则全量测试可能绿，但增量测试图仍引用不存在的
文件，或发布包继续暴露已经没有实现承诺的旧 API。

## 4. 阻断依赖

### B1：unified installed trust/approval 尚未闭合

plugin-runtime 已有 candidate、digest、activation generation、enable/disable/revoke；但 installed candidate
仍被强制 `defaultEnabled: false`，没有共享的 `approval-required -> disabled -> active` 持久状态机，也没有
approve/revoke/remove 事务。Host 的新 catalog control 目前只转发 `setEnabledPluginIds`。在这之前删除旧
trust/list/remove 会让用户无法安全启用和管理 installed 插件。

旧 `plugin-trust.json` 不能自动授权新 manifest：用户批准的是旧七档 registers 与同 realm UI，而不是
新 surface/background/native 权限。迁移只能保留审计事实，新包仍需重新批准且批准后先 disabled。

### B2：Host/CLI 的贡献消费尚未全部切到统一 registry

新 runtime 已能注册通用 contribution，但 tools、prompts、experts/expert packages、commands 与旧动态
event/interceptor 的所有真实消费者尚未全部只读它。删除旧 boot 前必须逐面证明：同一 snapshot 每项只
出现一次，disable/revoke 同 generation 一起消失，空 catalog 不由旧 loader 补位。

### B3：App 管理与资源授权仍依赖旧协议

`plugin.list` 尚未承载 installed approval/digest revision/remove 结果；App 旧 Pane 不能直接删。
`/plugin-asset` 又把旧 `registers.ui` 与 trust ledger 当授权事实；必须先由 catalog digest + generation +
surface/resource session 接管。旧同 realm JS 不得改名后混入新隔离 surface。

### B4：旧动态事件需要受信历史物化

旧 registrar 可注册任意模型可见 projector。删除 loader 后，历史事件不能由当前插件 generation 重解释，
也不能静默跳过。必须先完成 design §15 的签名 ownership proof、exact compat capsule、逐事件 model/UI
receipt 与 fork/import 重基准化。该阻断与
`diagnostics/external-agent-cli-replay-materialization.md` 的 R1–R6 同属一条平台管线，不得另造
`toposKernel` 专用 compat loader。

### B5：专家包与命令纯原语仍混在旧 Core 模块图

`plugin/commands.ts`、`pluginPromptFlag`、expert overlay 中有新主干仍在用的通用行为。最终 Core 删除必须
按调用者拆出/保留纯原语，不能一次删除 `plugin/**` 或 `composition/kernel-*` 后在 Host/CLI 各复制一份
校验和冲突算法。

## 5. 可独立实施分片

依赖图：`K1`、`K2` 可立即并行；`K3 -> K4 -> {K5, K6} -> K7 -> K8`。K5 与 K6 在 K4 后可并行；
K8 必须最后执行。

### K1：删除八个 provider 的兼容 `activate(registry)` 壳

**范围**

- 从八包 `src/index.ts` 删除 `activate` 与旧 registry type import，保留 provider 对象及其领域行为；
- 删除只服务兼容壳的 `McpConnectorRegistry` public interface 与 `ConnectorProviderRegistry`；不要删除
  MCP 内部 `createMcpConnectorRegistry()` 或 assistant-channel provider 校验/adapter；
- 把四个旧 provider test 改为真实 `src/plugin.ts -> consumed-slot` 注册断言，并保留 provider 配置行为；
- 检查八包 `dist/index.js/.d.ts` 和 package exports 不再暴露 `activate/addMcpConnector/
addConnectorProvider`。

**Red**

1. 从八个 manifest 动态派生 provider 集合，断言 package root export 没有 `activate`；不得手写八包名单
   作为唯一门禁。
2. 每个真实 runtime entry 注册 manifest 声明的 exact consumed slot；feishu 精确注册两个 slot。
3. 平台五包与公共 API 对 provider id/包名继续零侵入；发行清单仍是唯一枚举来源。

**Wire**

- 真实 bundled catalog 激活全部 provider，按 owner/slot materialize；逐个 disable/re-enable 时只撤销/
  恢复自己的 slot，其他 provider identity 与 contribution 不变。
- MCP/assistant-channel owner 从 slot 读到 provider；不经任何 Host wrapper registry。

**变异**

- 恢复任一 `activate(registry)` export：root-export 门禁红。
- 改错 feishu 第二个 slot：双槽 Wire 红。
- 让 provider disable 后 slot 仍在：lifecycle Wire 红。

**终止判据**

八包源码与构建产物无兼容 activate/registry API；真实 slot Wire 全绿。此时只能宣布“provider 兼容壳
已删除”，**不能**勾选 8.5。

### K2：删除 Host 两个死查询出口

**范围**

- 删除 `kernelPluginPromptDirsOf`、`kernelPluginPromptDeferralsOf` 及只验证这两个 getter 的测试；
- 保留 `workspacePromptDirs`、提示词迟到诊断、目录冲突与真实工作区 Wire。

**Red / Wire**

- 打开工作区仍取得当时已激活的 prompt dirs；迟到注册仍发一次结构化 notice；撤权后的下一工作区不再
  取得该目录。
- AST/export 门禁拒绝两个死符号回流。

**变异**

- 切断 `workspacePromptDirs` 的 catalog/legacy 任一当前真实输入时，对应工作区 Wire 红；证明不是通过
  删除断言把行为一起删掉。

**终止判据**

生产 export 与测试引用归零，真实 prompt 行为不变。此片只是减小旧 wrapper 面，不改变第二轨状态。

### K3：建立统一 installed approval 与管理事务

**范围**

- 在 plugin-runtime 建立来源无关、digest-bound 的 approval store/policy；bundled trust 仍来自发行
  catalog，installed 批准后先 disabled；
- management transaction 串行 approve/enable/disable/revoke/remove，绑定 revision/generation，并在
  返回前完成 runtime reconcile；
- 旧 v1 ledger 只读迁移审计事实，不继承 approved/enabled；坏账本 fail-closed；
- Host/CLI 只调用同一通用管理端口，不再直接写各自状态。

**Red**

1. 未批准 installed package 顶层模块执行计数为 0；摘要变化回到 approval-required。
2. approve 不激活；enable 才激活；revoke/enable 并发不能复活旧 generation。
3. remove 先 revoke/drain 再删除 exact staged object/source；失败不伪装成功。
4. 旧 ledger 同 id/digest 不自动授权新 manifest，损坏账本不退为空表。

**Wire**

- Host daemon 与独立 CLI 对同一 home、同一 revision 完成
  `approval-required -> disabled -> active -> revoked -> removed`；只有一个 writer 赢并返回最新状态。

**变异**

- 把旧 record 当 approved、approve 时顺便 enable、响应早于 reconcile、摘要变化仍沿用 grant、双 writer
  最后写赢，各自必须有红测。

**终止判据**

新 catalog 能完整替代旧 list/approve/revoke/remove 的机器事实；旧 RPC/App 尚未切换时先保留兼容读取，
但禁止它继续执行 `toposPlugin` candidate。

### K4：补齐统一 registry 的贡献消费投影

**范围**

- 为 tools、prompts、experts/expert packages、CLI/App commands、events/interceptors 建立唯一 runtime
  snapshot 投影；保留并迁移命令冲突、fabricated string、prompt origin/order、专家 shadow 等通用规则；
- snapshot 固定到一次 run/workspace/REPL 生命周期，不能中途读取两次 live registry 拼出半代结果；
- old kernel candidate 与新 `toposPlugin` candidate 不能同时向同一消费面供货。

**Red**

- 一个 synthetic `toposPlugin` 同时贡献各面，Host/CLI 每项只出现一次；disable 后下一 snapshot 全部
  消失，在飞 snapshot 保持同代。
- 两 owner 的命令/prompt/event/expert 冲突不依赖目录顺序，双方按既有安全语义拒绝。
- 空 catalog 时所有投影为空；放入可执行 `toposKernel` sentinel 也不能作为 fallback 被 import。

**Wire**

- `catalog -> candidate -> activation -> registry snapshot -> Host/CLI consumer` 真实纵切；恢复旧 adapter
  不能让删掉新 adapter 的测试假绿。

**变异**

- 同一 run 读取两次 live snapshot、删除 owner/generation 校验、恢复旧 fallback、放宽冲突为 first/last
  wins，各自必须红。

**终止判据**

所有消费面都有新主干的区分力测试；K5/K6 才能分别删除组合根旧 boot。

### K5：Host 切流并删除运行期 kernel wrapper

**范围**

- `run-wiring`、workspace prompt、expert/package、summon、slash command 全部只读 K4 snapshot；
- 删除 `kernel-plugins.ts` 的 boot state/registry/reload/贡献 getters，以及 Host 对 core
  `bootKernelPlugins/createKernelPluginRegistry` 的 import；
- management/resource 尚未切完的静态只读兼容必须精确隔离，不能继续执行入口或给模型贡献内容。

**Red / Wire**

- 真实 Host run 覆盖 tool/prompt/expert/event/interceptor/command；disable/revoke 后下一 run/workspace
  全部消失。
- `toposKernel` sentinel 放在安装目录，Host run、workspace、command、expert 均不执行它；删新 adapter
  后用例红而不是被旧 loader 顶上。

**变异**

- 恢复任一 `kernelPlugin*Of` 调用、恢复 boot import、让 disable 后 registry 残留、按目录顺序裁冲突，
  package/AST/Wire 门禁必须红。

**终止判据**

Host 生产运行路径对旧 boot/registry/getter 归零；`kernel-trust/plugin-assets` 只可作为 K7 前的明确
管理/资源兼容，不得执行 owner 代码或影响模型。

### K6：CLI 切流并删除二次 boot

**范围**

- connect、run、REPL 复用进程启动时唯一 filesystem runtime snapshot；
- 终端管理走 K3 端口；旧 trust card 改读新 manifest 权限事实；
- 删除 `commands/runtime-plugins.ts`、`bootCliKernelPlugins` 转出和旧 registry DTO。

**Red / Wire**

- CLI run-1 固定 generation N，切换后 run-2 才读 N+1；REPL command/tool/prompt/expert 同代出现/撤销。
- `toposKernel` sentinel 在 CLI 所有入口均零 import；新 adapter 被切断时正向 Wire 必须红。

**变异**

- 恢复 CLI old boot、直接写 lifecycle doc、命令返回早于 Host reconcile、同 run 热读 registry，各自红。

**终止判据**

CLI 源码、公开 runtime 入口、成功 fixture和生产构建产物无
`bootCliKernelPlugins/bootKernelPlugins/KernelPluginRegistry`。

### K7：App 管理面与资源面切到唯一 catalog

**范围**

- App 只消费 K3 catalog snapshot 与通用管理 RPC；删除 kernel listing/DTO/Panes/live-state 和
  `plugin.kernel.*` 调用；
- Host 删除旧 RPC、`kernel-trust.ts` 生产调用与 staged WeakMap；
- resource/surface 绑定 exact `{pluginId,digest,generation,stagedObject}`；旧 `/plugin-asset` 可执行 JS
  永久拒绝，不再 survey mutable install path 或读旧 ledger；
- 更新 tools 下 App module/management/affected-test 路由，删除已消失文件的构建引用。

**Red / Wire**

- App 的 approval-required/changed/disabled/active/failed/revoked/removed 全来自同一 revision；重启不调用
  旧 RPC 即恢复。
- source 在批准后变化、disable、revoke、remove 都使既有 resource/surface handle fail-closed；只有 exact
  active generation 可读行为资源。

**变异**

- App 合并旧 listing、resource 回读 mutable path、disabled 仍开放行为 surface、旧 JS 返回 200、工具测试
  路由继续引用旧文件，各自必须红。

**终止判据**

Host/App 对 `plugin.kernel.*`、kernel DTO/Panes、旧 trust/resource survey 归零；用户产品面只有一个插件
列表和一套状态机。

### K8：受信历史兼容与 Core 旧协议物理删除

**范围**

- 复用 design §15 的发行签名 ownership proof、declarative compat capsule、逐事件 model/UI receipt 与
  publication gate；不得新建 kernel 专用可执行 compat loader；
- 迁走仍通用的 command/prompt/expert 校验后，删除 Core 旧 manifest/trust/loader/discovery/registrar 及
  public exports；
- 成功 fixture 全改成 synthetic `toposPlugin`，只保留 contract 拒收与旧 ledger 审计迁移 fixture；
- 清理 affected-test/build/export 路由并检查实际发布产物。

**Red**

1. 有合法 proof + exact capsule digest 的旧事件字节等价回放；当前插件 disabled 或包已卸载但 receipt
   齐全时结果不变。
2. proof/capsule/receipt 缺失、digest/version/owner 冲突明确 fail-closed；未知第三方事件不静默跳过。
3. 恢复旧 parser/loader/RPC/projector switch 任一处，物理边界门禁红。
4. 删除具体 provider/业务插件包后 Core/Host/CLI/App 仍能 build/typecheck；空 catalog 可启动。

**Wire**

- `旧日志 -> ownership proof -> declarative capsule -> durable receipt -> generic replay -> App transcript`
  与 `fresh installed catalog -> run` 同时通过。
- 检查 source、package metadata、生成的 `.js/.d.ts`、desktop/portable staged catalog 和测试路由；不能只
  扫 TypeScript 源码。

**变异**

- installed manifest 自创 claim、digest 不符仍执行、缺 receipt 当 none、恢复旧 manifest 成功 fixture、
  public barrel 重新导出旧符号，各自必须红。

**终止判据**

满足第 6 节全部删除判据后，才可勾选 8.5。

## 6. 8.5 最终删除判据

以下条件必须同时成立：

1. 八个 provider 只通过真实 `toposPlugin` runtime entry + consumed slot 运行；root export 与构建产物不再
   暴露兼容 `activate(registry)`，Host 不存在 provider wrapper registry。
2. Host/CLI 每个进程只有一个 filesystem plugin runtime；tools/prompts/experts/commands/events/
   interceptors 只来自同一 generation snapshot。
3. installed 插件有持久、digest-bound 的 approval/enable/revoke/remove 状态机；旧 ledger 不自动授权。
4. App 只读统一 catalog；`plugin.kernel.*`、kernel Pane/DTO/live-state 与旧资源 survey 全部删除。
5. Core 不再拥有 `toposKernel` parser、trust store、Node discovery、loader、registrar 或相关 public export。
6. 旧动态事件只由受信 compat receipt 重建；缺 proof/capsule/receipt fail-closed，不执行当前插件猜历史。
7. 成功测试 fixture 全部使用 `toposPlugin`；旧字段只出现在 contract 拒收、旧 ledger 审计迁移和历史设计
   的精确 allowlist 中。
8. 下列类别在**生产源码、package metadata、生成构建产物和 staging 产物**中均为零：
   `toposKernel`、`KernelPluginRegistry`、`bootKernelPlugins`、`bootCliKernelPlugins`、
   `plugin.kernel.*`、`addMcpConnector` 兼容入口、`addConnectorProvider` 兼容入口。
9. provider lifecycle、空 catalog、删包构建、Host/CLI/App installed lifecycle、历史 receipt、增量测试路由
   与全仓 typecheck/test/lint/build/format/diff check 均有本次新鲜证据；关键变异逐字节恢复。

旧字段拒收源码/测试和 OpenSpec 历史文字不计入第 8 条，但必须使用文件级+语义级精确 allowlist；不得
豁免整个 Core、test 或 openspec 目录。任何新的生产命中都视为第二轨复活。

## 7. 下一位实现代理的第一片

下一位代理只实施 **K1**，不要顺手进入 K2–K8，也不要修改 Core/Host/App/CLI 的 `toposKernel` 路径。
K1 的精确文件集合是：

- `packages/topos-connector-{canva,feishu,github,netease-mail,notion,tencent-meeting}/src/index.ts`；
- `packages/topos-assistant-channel-{wecom,weixin}/src/index.ts`；
- `packages/topos-plugin-mcp/src/connectors/{types,index}.ts`；
- `packages/topos-plugin-assistant-channels/src/provider.ts` 与其 barrel export（若删接口后 barrel 无需改，则
  不制造无意义 diff）；
- 四份仍直接调用旧 `activate` 的 `provider.test.ts`：canva、github、netease-mail、notion；
- 八份既有 `plugin-entry.test.ts` 只在缺断言时补 exact slot，不重写 provider 领域测试；
- provider 派生的 Acceptance 边界/Wire 文件；若并行分支已经提供逐 provider lifecycle Wire，复用并
  增补 root-export 断言，不新建重复套件。

实施顺序：

1. **Red**：从 workspace manifest 的 consumed connector slot 派生 provider 包目录；对每个 build 后的
   package root 动态 import，断言 `Reflect.ownKeys(namespace)` 不含 `activate`；静态断言
   `McpConnectorRegistry`、`ConnectorProviderRegistry`、`addMcpConnector` 兼容入口和
   `addConnectorProvider` 兼容入口不再从 provider/public API 输出。此时现状应稳定红。
2. **Green**：只删除八个 `activate(registry)` 与两个仅兼容 interface；保留 provider 对象、MCP 内部 map
   registry、provider 校验和 slot owner runtime。
3. **Wire**：逐包 build 后，从真实 desktop profile catalog 激活八个 provider，断言 manifest exact slot
   与 runtime contribution 对账；feishu 为两个 slot。逐一 disable/re-enable 时仅对应 owner contribution
   消失/恢复。
4. **变异**：向任一 `index.ts` 恢复 `export function activate`，root-export Red 精确失败；改错 feishu
   assistant-channel slot，双槽 Wire 失败；令 disable 不撤 slot，lifecycle Wire 失败。每处逐字节恢复。
5. **验证**：八个 provider 包、`@topos/plugin-mcp`、`@topos/plugin-assistant-channels` 与
   `@topos/plugin-acceptance` 的 test/typecheck/lint/build，随后 Prettier 与 `git diff --check`。提交只含 K1
   文件，提交后 8.5 保持未勾选。

K1 的成功证明是“发布 API 和真实 Wire 只剩 slot”，不是简单 `rg activate`：每个 `ToposPluginModule`
本身仍合法拥有 `activate(registrar)`，门禁必须精确区分 package root 的旧 registry adapter 与 manifest
runtime entry，不能误杀所有名为 `activate` 的方法。
