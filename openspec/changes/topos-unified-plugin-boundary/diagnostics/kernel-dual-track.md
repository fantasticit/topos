# `toposKernel` 完整第二轨诊断与收敛切片

> 诊断基线：`feat/unified-plugin-boundary` / `93722a44`，2026-10-04。
> 本文只诊断旧 `toposKernel` 生产链及其向统一 `candidate → activation` 管线的迁移顺序；
> 不修改 `tasks.md`、`migration-ledger.md`，也不把尚未实施的工作写成完成事实。

## 结论

旧 `toposKernel` 不是一组可直接删除的兼容类型，而是一条仍被 Host、CLI、App 真实消费的第二套
生产运行时。当前两个组合根都会先启动新运行时：

```text
<home>/plugins + bundled catalog
  → startFilesystemPluginRuntimeHost
  → discoverInstalledPlugins / loadBundledPluginCandidates
  → activateCandidates
  → PluginContributionRegistry
```

但随后又会在真实运行路径上启动旧运行时：

```text
<home>/plugins
  → discoverKernelPlugins
  → parseKernelPluginManifest(toposKernel)
  → legacy plugin-trust.json
  → bootKernelPlugins / createKernelPluginRegistry
  → Host/CLI 各自的工具、提示词、专家、命令和事件注册表
```

因此同一个 `<home>/plugins` 目录正被两个互相矛盾的 parser 扫描：新 parser 明确拒绝
`toposKernel`，旧 parser 又把缺少 `toposKernel` 的新包当成非插件。新 installed candidate 被强制改成
`defaultEnabled: false`，目前又没有统一 `plugin.approve/enable/revoke/remove` 生命周期，所以实际上
**新路能发现 installed 包，却不能让用户安全地批准并启用；旧路仍是 installed 插件唯一可工作的路**。

根因不是“还留着旧 loader”，而是统一管线尚未接管下面四项职责：

1. installed 摘要授信与启用分离；
2. Host/CLI 对工具、提示词、专家、命令和专家包的真实消费；
3. App 的批准、撤权、移除和旧同 realm UI 资源面；
4. 旧动态事件 projector 与旧插件资产的历史兼容。

在这四项完成前先删旧链会造成真实功能退化；继续保留两轨则会维持双重扫描、双重状态和潜在的
“新目录显示一套状态、旧 loader 实际执行另一套代码”问题。

## 一、两条生产管线的断点

### 1. 新管线已经接入组合根，但 installed 生命周期不闭合

- Desktop Host 在 `packages/topos-host/src/main.ts` 启动
  `startFilesystemPluginRuntimeHost()`，传入 bundled catalog 与 `<home>/plugins`。
- CLI 在 `packages/topos-cli/src/cli.ts` 启动同一函数，随后从统一 registry 分派新的 CLI contribution。
- `packages/topos-plugin-runtime/src/installed-discovery.ts` 已做到延迟 import、全树摘要、符号链接拒绝，
  并把 installed manifest 的 `defaultEnabled` 强制改为 `false`。
- `packages/topos-plugin-runtime/src/host-runtime.ts` 已统一 bundled/installed candidate、依赖图、activation
  transaction、贡献 registry 与 enable/disable generation。

缺口是：`PluginRuntimeHostOptions` 没有 trust store/policy，catalog 没有 approved digest，通用控制面也
没有 `plugin.approve/revoke/remove/enable/disable`。Host 的 capability 投影又只纳入 bundled manifest，
所以 installed candidate 既不会启动，也没有 UI/RPC 能把它从 `approval-required → disabled → active`。

### 2. 旧管线仍在模型请求之前启动

Host 的 `packages/topos-host/src/kernel-plugins.ts` 仍调用 core 的 `bootKernelPlugins()`，并维护独立的
`BootState`、串行 boot/reload 队列、loaded 集合和旧 registrar。真实消费者包括：

| 旧产物                          | 生产消费者                                                                                     | 当前效果                     |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------- |
| tools                           | `topos-host/src/run-wiring.ts#kernelPluginToolsOf`                                             | 进入模型工具表               |
| experts                         | `run-wiring.ts#kernelPluginExpertsOf`                                                          | 进入 Agent/专家合成          |
| prompt flags                    | `run-wiring.ts#kernelPluginPromptFlagsOf`                                                      | 进入 prompt context          |
| prompt directories              | `host-workspace-context.ts`、`workspace-creation.ts#workspacePromptDirs`                       | 打开工作区时读取旧插件提示词 |
| expert packages                 | `plugin-run-preparation.ts`、`plugin-platform-context.ts`、`summon-avatar.ts`、`run-wiring.ts` | 提供专家正文、技能和头像     |
| slash commands                  | `plugin-command-rpc.ts#kernelPluginCommandsOf`                                                 | 提供 Desktop 斜杠命令        |
| event projectors / interceptors | core 旧 registrar 直接注册进进程级表                                                           | 影响重放与每次运行           |

CLI 同样不是只保留类型：

- `commands/connect.ts` 与 `commands/repl-session.ts` 调用 `bootCliKernelPlugins()`；
- `commands/runtime-plugins.ts` 再建一份旧 registry 并执行 `bootKernelPlugins()`；
- 返回值继续流入 `runtime-options.ts`、`runtime-scopes.ts`、`runtime-plugin-wiring.ts`、
  `expert-team.ts` 与 REPL 命令合成。

这意味着 Host/CLI 已经启动的新 `PluginContributionRegistry` 并未完全替代旧结果；同一进程会同时拥有
新 registry 贡献和旧 registry 贡献。

### 3. 旧授信与控制面仍是完整产品路径

`packages/topos-host/src/kernel-trust.ts` 仍提供旧包的列出、批准、撤权、移除和批准后 reload；
`packages/topos-host/src/control.ts` 仍公开：

- `plugin.kernel.list`
- `plugin.kernel.approve`
- `plugin.kernel.revoke`
- `plugin.kernel.remove`
- `plugin.kernel.commands`

`packages/topos-host/src/main.ts` 仍把 `confirmKernelPlugin` 注入 `HostOptions.pluginTrust`。App 不是旁观者：

- `features/capabilities/data/kernel-plugin-commands.ts` 调用全部旧 RPC；
- `features/capabilities/ui/KernelPluginPane.tsx` 展示旧七档 `registers` 与旧三态授信；
- `app/composition/{host-actions,host-commands,app-flows,AppPanes,live-state}.ts(x)` 保存旧 listing、执行批准/
  撤权/移除，并在批准后重拉旧命令；
- `host-commands.ts#loadTrustedPluginSurfaces` 仍按旧 listing 发现旧 UI。

与此同时 App 又通过 `plugin.list` 读取新 `toposPlugin` catalog。插件页因此仍有两份状态源：新 catalog
的 `PluginState` 与旧 kernel listing 的 `unknown/changed/trusted + loaded`。

### 4. 旧资源出口仍由旧授信判定

`packages/topos-host/src/http-face.ts` 仍把 `/plugin-asset/**` 交给
`packages/topos-host/src/plugin-assets.ts`。后者每次请求都重新 `surveyKernelPlugins()`、读取旧账本并检查
`registers.ui`。这条路径负责旧专家头像、样式和同 realm JS；不能在新 catalog surface/resource
session 接管前直接删除。

旧 `registers.ui` 与新 `declares.surfaces` 也不是同义字段：前者允许代码进入 App 自身 realm，后者要求
surface session/realm 与 capability bridge。机械改字段会悄悄改变安全模型。

## 二、真实生产消费者清单

### Core：旧协议与运行时所有者

| 模块                                                          | 当前职责                                               | 结论                                                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `src/plugin/types.ts`                                         | `KernelPluginManifest/Registrations`、旧错误码         | 统一切换后删除；不得搬成影子类型                                                                   |
| `src/plugin/manifest.ts`                                      | 解析 `toposKernel` 与七档 `registers`                  | 删除；新 parser 已在 plugin-contract                                                               |
| `src/plugin/trust.ts`                                         | v1 旧账本格式、判定、确认请求                          | 迁移历史数据后删除；新授信应归 plugin-runtime                                                      |
| `src/plugin/loader.ts`                                        | 授信 gate、import、旧 activate 与 undeclared 差集      | 由 candidate/activation 取代后删除                                                                 |
| `src/node/kernel-plugins.ts`                                  | 旧 discovery、摘要、动态 import、Node trust store      | discovery/import 删除；摘要复用新 runtime；旧账本只保留一次迁移 reader                             |
| `src/composition/kernel-plugins.ts`                           | 旧 registrar、survey、boot、revoke                     | Host/CLI 切流后整体删除                                                                            |
| `src/composition/kernel-plugin-contrib.ts`                    | prompt flag/dir、事件与 interceptor 守卫、二次装配诊断 | 通用且仍需要的规则迁到 plugin-runtime/node-api；旧 registry adapter 删除                           |
| `src/composition/plugin-experts.ts`、`expert-packages.ts`     | 旧贡献形状叠加专家与包内资产                           | 改吃统一 registry/catalog 形状；不是原样删除                                                       |
| `src/plugin/commands.ts`                                      | 命令校验、展开、撞名裁决                               | 行为仍有新贡献消费者，应迁到合适的公共插件 API/UI API；不能随旧 loader 一起删，也不能继续留在 core |
| `src/plugin/control.ts`                                       | 旧通用 control shape                                   | 现有插件改用 node-api 的 `PluginControlContribution` 后删除                                        |
| `src/plugin/index.ts`、`src/index.ts`、`composition/index.ts` | 旧公开转出                                             | 最后删除，作为编译期删除证明                                                                       |

### Host：旧执行、管理与资源面

必须迁移而非直接删：

- `kernel-plugins.ts` 的消费语义：工具、prompt、命令、专家、专家包、贡献撤销；目标是统一
  `PluginContributionRegistry` 与 activation control。
- `kernel-trust.ts` 的用户动作与并发语义：摘要批准、changed 判定、撤权和 remove；目标是 runtime
  的 installed lifecycle，不得在 Host 重写第二份判据。
- `plugin-command-rpc.ts`：保留“跨插件撞名双方拒绝”的产品行为，但来源只读统一 registry。
- `plugin-assets.ts`/`http-face.ts`：旧 `/plugin-asset` 客户端全部切到 catalog resource/surface session 后
  删除旧 survey 判定；静态图片等非 surface 资源需要统一、摘要绑定的只读出口。
- `run-wiring.ts`、`host-workspace-context.ts`、`workspace-creation.ts`、`plugin-run-preparation.ts`、
  `plugin-platform-context.ts`、`summon-avatar.ts`：逐项改读新 registry/catalog，不能留下
  `kernelPlugin*Of` wrapper。
- `control.ts`、`main.ts`、`host-options.ts`、`summon-rpc.ts`：切到通用 plugin 方法和 activation control，
  移除 `plugin.kernel.*` 与旧 `PluginTrustPrompt`。

可在消费者切完后删除：`kernel-plugins.ts`、`kernel-trust.ts` 及其只服务旧轨的测试；删除前必须有
新管线的行为对照用例，不能删测试冒充完成。

### CLI：旧二次启动与终端授信

必须迁移：

- `commands/plugin-trust.ts` 的终端确认 UX 要改接统一 trust request；机器事实来自
  `ToposPluginManifest` 与 candidate digest，而不是旧 `registers`。
- `commands/connect.ts`、`repl-session.ts` 应只接收进程启动时创建的 `PluginRuntimeHost`/registry，
  不再调用 `bootCliKernelPlugins()`。
- `runtime-options.ts`、`runtime-scopes.ts`、`runtime-plugin-wiring.ts`、`expert-team.ts` 改读统一贡献。
- 新旧 CLI command 合并路径统一后，删除 `commands/runtime-plugins.ts` 与 `runtime.ts` 的旧转出。

### App：旧第二张插件页与影子 DTO

以下整族最终删除，而不是改名后继续维护：

- `features/capabilities/model/kernel-plugin*.ts`
- `features/capabilities/data/kernel-plugin-commands.ts`
- `features/capabilities/ui/KernelPluginPane.tsx` 与 `KernelPluginRemove.tsx`
- composition/live-state 中 `kernelPlugins` 字段和 `onApproveKernelPlugin/onRevokeKernelPlugin/
onRemoveKernelPlugin` 分支

用户可见行为迁到 catalog 驱动的通用插件管理面：只消费 `PluginState`、manifest 静态权限事实和通用
`plugin.approve/enable/disable/revoke/remove` 结果。旧 `unknown/changed/trusted + loaded` 不应再形成另一套
App 状态机。

## 三、历史数据与 manifest 兼容裁决

### 1. 旧 manifest 不得自动改写后执行

新 parser 目前明确报“旧字段 `toposKernel` 已不再接受”，这个方向正确。不能把：

```json
{ "toposKernel": { "entry": "index.mjs", "registers": { "...": [] } } }
```

机械包装成 `toposPlugin` 后继续 import，原因是贡献语义已经变化：

- `tools/events/interceptors/prompts` 需要新 registrar、声明对账、owner 和 lifecycle；
- `commands` 已拆成 `appActions`/`cliCommands`，不能猜宿主；
- `experts` 需要 catalog/专家包迁移语义；
- `ui` 从 App 同 realm JS 改成隔离 surface，安全边界完全不同；
- 新 manifest 还要求 capability、protocol、依赖、surface layout/lifecycle 等旧清单没有的事实。

因此旧包应成为明确的 `incompatible`/rejected 诊断，保留目录、不执行入口，并给出“升级插件包”的
动作。官方八个 provider 已改为 `toposPlugin`；仓库内 remaining `toposKernel` 只应存在于专门的拒收/
迁移 fixture，不应继续作为成功 fixture。

### 2. 旧授信记录不能自动授权新插件

旧账本位于 `<home>/users/plugin-trust.json`，版本 1，记录 `{id,digest,approvedAt,registers}`。旧、新目录
摘要算法都是“相对路径 + 文件 sha256 排序后再 sha256”，但这不构成可继承授权：

- 把 package.json 从 `toposKernel` 改成 `toposPlugin` 本身就改变摘要，旧 verdict 会变成 changed；
- 即使人为保持相同 digest，用户批准的是旧七档声明和同 realm 权限，不是新 manifest 的声明、surface、
  background/native capability 与 lifecycle；
- 旧记录没有来源、protocol、manifest digest、native capability policy，也没有“授信但禁用”状态。

迁移规则必须是：旧记录只作为审计证据读取，**不自动生成新 approved record，不自动 enable**。第一次
看到已升级的新 manifest 仍进入 `approval-required`；用户批准后进入 `disabled`，再显式启用。旧账本在
新账本原子写入和迁移 proof 完成前不得删除；迁移完成后可归档或按设计定义的 tombstone 保留，但不能
再参与执行判定。坏旧账本继续 fail-closed，并给出可诊断错误，不能当空表。

### 3. 启用偏好不能混同授信

现有 `capabilities/disabled.json` 表达 bundled capability 的“缺省开启、列出关闭项”；旧 trust ledger
表达 installed 的“允许 import”。统一后必须分别迁成：

- trust：bundled 由发行 catalog policy 给出，installed 由摘要绑定批准给出；
- enabled preference：bundled/installed 都使用同一个 plugin id 状态，installed 批准后仍缺省 disabled。

不能把旧 trust record 当 enabled=true，也不能把 `capabilities/disabled.json` 中未出现某 id 当作一个
installed 插件已经被授权。迁移需在同一 runtime management transaction 中串行写入，避免批准、启用、
撤权互相复活。

### 4. 历史会话与动态 projector

旧 `toposKernel` 可以注册任意模型可见 event projector。移除旧 loader 后，历史会话若仍含这些事件，
不能靠“插件以前装过”继续回放，也不能把未知事件当不可见后跳过。每个要继续支持的旧插件必须升级为
`toposPlugin` 并提供 design 规定的 compat ownership/materialization；旧 event type 的 owner 与 compat
digest 由权威 legacy ownership catalog/append-only claim 证明。

对未知第三方旧插件，平台无法自动推导 projector。正确结果是 fail-closed，指出 unknown event type 与
需要受信 compat capsule；不能为了删除旧轨而保留一个偷偷动态 import 旧包的“兼容 loader”，那只是把
第二轨改了名字。

### 5. 旧专家包、命令与 UI 资产

- 包内 `expert.json`、技能、头像等数据可由新 manifest 明确声明的 migration/compat contribution 读取；
  未授信 installed 包的迁移入口不得执行。
- 旧 slash command 模板没有可靠的 App/CLI 目标信息，必须由插件新 manifest/activation 明确重报。
- 旧 `registers.ui` 代码不得通过新资源出口继续在 App realm 执行；插件必须提供 surface bundle。
- 旧 `/plugin-asset/**` URL 若已持久化，只能提供有时限的只读静态资产兼容或明确 404/迁移诊断；不得以
  URL 兼容为由恢复旧可执行 JS 出口。

## 四、统一 candidate/activation 管线的接入点

唯一应扩展的主干是：

```text
filesystem-host.ts
  → bundled-loader.ts / installed-discovery.ts
  → host-runtime.ts（来源选择、trust、enabled preference、依赖状态）
  → candidate-pipeline.ts（有序 activation）
  → activation.ts（声明对账、原子发布、revoke/drain）
  → contribution-registry.ts（Host/CLI 唯一消费源）
```

具体接入原则：

1. `PluginCandidate` 保持 bundled/installed 的共同输入形状，但携带来源政策所需的静态事实；不要为
   installed 新建第二种 activation。
2. trust gate 放在 `host-runtime.ts` 的 candidate selection 与任何 `load()` 之间。bundled policy 与
   installed digest approval 都产出统一状态；`beforeActivation` 迁移入口只能在来源已获准后执行。
3. `RuntimeActivationControl` 扩成统一管理事务，负责 approve、enable、disable、revoke、remove 的串行化、
   generation、drain 和状态发布；Host 只转发通用请求，不保存 `staged` WeakMap 或旧 loaded 表。
4. Host/CLI 的工具、prompt、命令、专家等只从 `PluginContributionRegistry` 取。已有
   `agent-contributions.ts`、CLI catalog contribution 与通用 control/slot 消费是正确样板；补缺失的专家/
   静态资产投影，不再调用 `kernelPlugin*Of`。
5. catalog 是 App 唯一状态源。`plugin.list` 返回批准态、启用态和诊断；其他通用方法只接受 plugin id、
   digest/generation 与 opaque params，不引入 `plugin.kernel.*` 别名。
6. 静态资源/surface 由 catalog 中的 package root、digest、声明和 realm session 共同授权；不再重新扫
   `<home>/plugins` 或读取旧 trust ledger。

## 五、可独立 TDD / Wire / 提交的四个切片

四个切片必须串行落地；每片都能单独产生行为价值和删除证据，且不靠长期双写收尾。

### 切片 1：installed trust 与 management 状态机进入统一 runtime

**范围**

- 在 plugin-runtime 建立来源无关的 trust policy/store contract 与 installed 摘要批准记录；bundled trust
  继续来自发行 catalog policy。
- `host-runtime.ts` 在 `candidate.load()` 前产出 `approval-required/disabled/active/incompatible`；批准后仍
  disabled，enable 才执行 activation。
- 提供通用、串行的 `approve/enable/disable/revoke/remove` activation control；Host 与 CLI 只注入存储、
  终端/UI 确认通道和移除能力。
- 实现旧 v1 trust ledger 的只读迁移：保留审计事实、不继承授权；坏账本 fail-closed。

**Red/Green**

- 未批准 installed candidate 的顶层模块绝不执行；内容变化回到 approval-required。
- 批准不激活；显式 enable 才激活；revoke 与 enable 并发不能复活贡献。
- bundled 与 installed 同 id 缺省拒绝覆盖；开发 override 仍要求 installed 授信。
- 旧 trust record 不自动放行同 id 新 manifest；旧账本损坏不会退化成空表。

**Wire**

- Host `plugin.list/approve/enable/disable/revoke/remove` 与 CLI terminal trust 共用同一 runtime/store。
- 重启后状态从持久文档恢复，Host 与 CLI 对同一目录得到同一 verdict。

**提交边界**

新 runtime 与通用管理 RPC 可上线；旧 loader 暂留用于尚未切流的贡献消费者，但不得再拥有新
`toposPlugin` candidate。此提交不删除旧 App pane。

### 切片 2：Host/CLI 运行贡献全部切到统一 registry

**范围**

- 为 tools、prompts、events/interceptors、cli/app commands、experts/expert packages 补齐统一 registry
  消费 adapter；通用规则从 core 旧模块迁到 plugin-runtime/node-api 合适入口。
- Host `run-wiring`、工作区 prompt、专家与命令路径全部改读 registry。
- CLI 删除 `bootCliKernelPlugins()` 调用，connect/REPL 复用进程启动时唯一的 runtime host。

**Red/Green**

- synthetic `toposPlugin` 同时贡献工具、prompt、event、interceptor、命令和专家资产；Host 与 CLI 各自
  只出现一次，禁用后全部消失。
- 两个插件命令/事件/提示词冲突仍 fail-closed，结果不依赖目录顺序。
- 空 catalog 下 Host/CLI 没有任何插件贡献；删掉旧 `toposKernel` fixture 不影响测试。

**Wire**

- catalog → candidate → activation → registry → Host run/CLI REPL 的真实纵切；变异删除 registry 消费或
  改 owner id 时用例必须红。
- 重启、批准后 enable、运行间 disable 都不触发第二次旧 import。

**提交边界**

删除 CLI `commands/runtime-plugins.ts` 及其旧转出；Host 的 `kernel-plugins.ts` 只在 App/旧资源切换完成前
暂留管理兼容，不再进入 run/workspace/command 消费。

### 切片 3：App 管理面与资源面切到 catalog

**范围**

- App 插件页只使用新 catalog `PluginState` 与通用管理 RPC，删除 kernel listing/DTO/pane/live-state。
- 通用 surface/resource session 接管静态资产与 UI；Host 资源授权绑定 catalog entry + digest + state。
- 批准、启用、禁用、撤权、移除后以 catalog generation 重拉，不再重拉旧 kernel command/listing。

**Red/Green**

- approval-required、changed digest、disabled、active、failed、revoked 的 App 状态只来自 `plugin.list`。
- 未授信/摘要变化的 installed 包不能获取任何可执行 surface；已授信但 disabled 只允许 management
  surface。
- 移除包同时撤销贡献、资源 session 与磁盘目录；失败不伪装成功。
- 旧 `/plugin-asset` 对 JS fail-closed；新 surface 无需 `registers.ui`。

**Wire**

- installed synthetic package → list → approve → enable → surface/command 可见 → disable/revoke/remove →
  App 状态与 runtime 一致的桌面纵切。
- 重启后无需旧 `plugin.kernel.*` 即可恢复状态。

**提交边界**

删除 `plugin.kernel.*` RPC、Host `kernel-trust.ts`/旧资源判定，以及 App `KernelPlugin*` 整族。此时产品面
只剩一个插件列表和一套状态机。

### 切片 4：历史 compat 收口与 core 旧协议物理删除

**范围**

- 为仍需支持的旧事件完成 ownership claim、compat materialization 与 replay proof；未知第三方事件保持
  fail-closed。
- 删除 core `plugin/{types,manifest,trust,loader}.ts`、`node/kernel-plugins.ts`、
  `composition/{kernel-plugins,kernel-plugin-contrib}.ts` 及旧公开转出。
- 将仍有新消费者的 command/control 纯原语迁到公共插件 API 后，删除 core 影子实现。
- 把所有成功 fixture 改为 synthetic `toposPlugin`；只保留明确断言旧 manifest 被拒的 fixture。

**Red/Green**

- 带旧事件的真实会话在 compat 齐全时字节等价回放；缺 owner/capsule 时明确阻断。
- 全仓生产源码、package metadata、构建产物不含 `toposKernel`、`KernelPluginRegistry`、
  `bootKernelPlugins`、`plugin.kernel.*`。
- 删除任一具体插件包后 core/host/app/CLI 仍可 build/typecheck；空 catalog 可启动。

**Wire**

- 旧日志 → ownership/compat → receipt → replay → App transcript 的纵切，以及 fresh profile 新插件
  catalog → run 的纵切同时通过。
- 变异恢复旧 parser 接受、恢复旧 RPC 或让未知旧事件静默跳过时，边界/历史用例必须红。

**提交边界**

这是唯一可以宣告 `toposKernel` 退役的提交。提交后 `rg toposKernel` 只允许命中拒收测试与历史设计文字；
任何生产命中都视为第二轨复活。

## 六、不可采用的捷径

1. **让新 parser 临时接受 `toposKernel`。** 这会把安全语义不同的旧字段伪装成兼容 minor，且永久留下
   两种身份。
2. **用旧 trust ledger 直接初始化新 approved/enabled。** 用户从未批准新 surface/background/native
   声明，自动继承是越权。
3. **保留 `kernelPlugin*Of` 薄 wrapper，内部改读新 registry。** 名字与 DTO 会继续把 App/Host 固化在
   第二套概念上，违反物理所有权门禁。
4. **先删旧测试再删实现。** 旧测试中有摘要 TOCTOU、撤权并发、冲突双方拒绝、路径边界等有效行为；
   应先把这些断言迁到统一管线，再删除旧 fixture。
5. **把旧 projector loader 叫 compat。** compat 必须由新 manifest 声明、经 ownership/digest 对账并追加
   materialization；动态执行任意旧包不是兼容，而是继续运行第二轨。

## 七、完成判据

只有同时满足以下条件，P0 才能从“完整第二轨”降为“已删除”：

- Host/CLI 每个进程只创建一个 plugin runtime host，所有贡献只来自一个 registry；
- installed 包有完整的 approval-required → disabled → active → draining/revoked 状态机；
- App 只读 `plugin.list`，没有 kernel listing、旧 DTO、旧 pane 或 `plugin.kernel.*`；
- 资源请求不再调用 `surveyKernelPlugins()` 或读取旧账本；
- core 不再拥有 manifest、loader、trust、Node discovery 或旧 registrar；
- 旧账本不会自动授权新包，旧事件不会因插件缺席静默改变模型历史；
- 成功路径 fixture 全部是 `toposPlugin`，旧字段只在拒收/迁移测试中出现；
- 全量 ownership、删包构建、空 catalog、Host/CLI/App Wire 与变异检验均能杀死第二轨复活。
