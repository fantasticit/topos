# K7 / K8 当前生产链审计：管理、资源、历史兼容与 Core 旧轨

> 审计基线：`codex/k4-g1` / `694632d9ffbed51b92dbb7cd84a3b3dc34d08df3`，
> 2026-10-06。本文只记录当前事实与后续切片，不实施生产改动，也不勾选 8.5。

## 结论

K7、K8 都未进入可整体删除状态。

- **K7 的产品面仍是双轨**：App 启动同时读取 `plugin.list` 与
  `plugin.kernel.list/plugin.kernel.commands`；插件页同时渲染统一 catalog、旧 kernel pane 与静态
  capability pane。批准、撤权、移除仍只走旧 RPC。
- **K7 的资源面仍是双轨**：统一 `/plugin-surface/<token>/...` 已上线，但旧
  `/plugin-asset/<id>/...` 仍会按 `toposKernel.registers.ui` 与 v1 trust ledger 返回可执行 JS，App 启动后
  还会把它动态导入当前 realm。
- **K8 的 Core 旧轨不是死代码**：Host 仍经 `kernel-plugins.ts` 调用 Core 的旧 discovery、manifest
  parser、trust store、loader 与 registrar，并把旧工具、专家、专家包、prompt、命令、event projector 和
  interceptor 接入真实生产运行。
- **历史兼容地基已部分存在，但 publication pipeline 未闭合**：签名 ownership proof、不可变
  compat capsule 捕获、Core 持久 model/UI receipt、fork rebase 已有实现；但 catalog 的 `loadCompat()`
  目前没有生产 materializer 消费者，声明式规则 schema/解释器、逐事件生成与追加 receipt 的服务仍缺。
- **K4 Host facade 仍未 Wire**：`materializeHostPluginGeneration()` 只有测试和 barrel export；生产
  `run-wiring.ts` / `run-driver.ts` 直接读 snapshot registry，同时叠加旧 kernel getters。不能用 K4 Runtime
  已有 materializer 推断 Host 已完成 K5。

因此依赖不是 `K7 -> K8` 两步，而是：

```text
K3 installed approval lifecycle ─┬─> Host 通用 management RPC ─> App K7 管理切流
                                └─> K5 Host 运行消费切流 ───────┐
K4 generation materializers ────────────────> K5 ───────────────┤
统一 surface generation/session 加固 ───────> K7 资源切流 ──────┤
ownership proof + capsule + receipt ─> compat 解释/物化/发布 ───┤
                                                               v
                                              K8 Core 旧协议物理删除

8.6 静态 capability/prompt/surface 迁移 ──独立依赖各 owner 迁移，不并入 K7/K8 偷删
```

## 1. 真实生产调用链

### 1.1 Host 旧执行轨仍会 import `toposKernel`

桌面组合根在 `main.ts#createDesktopHost` 仍把 `confirmKernelPlugin()` 注入
`HostOptions.pluginTrust`。旧包随后在多个真实入口触发同一份懒 boot：

```text
App bootstrap: plugin.kernel.commands
或 Host run / expert / workspace consumer
  -> host/kernel-plugins.ts#fullBoot/bootOnce
  -> @topos/core#bootKernelPlugins
  -> core/node/kernel-plugins.ts#discoverKernelPlugins
  -> core/plugin/manifest.ts#parseKernelPluginManifest(toposKernel)
  -> core/plugin/trust.ts + <home>/users/plugin-trust.json
  -> core/plugin/loader.ts#loadKernelPlugins
  -> import(entry) -> activate(old registry)
```

旧产物的当前生产消费者如下。

| 旧产物              | Host 生产消费者                                                                                                          | 进入的真实面                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| tools               | `run-wiring.ts#pluginWiringOf -> kernelPluginToolsOf`                                                                    | 主模型工具表                     |
| experts             | `run-wiring.ts#wiringFactsOf`、`plugin-run-preparation.ts`                                                               | 主运行与 preparation 专家源      |
| expert packages     | `summon.ts`、`summon-avatar.ts`、`summon-external-runtime.ts`、`plugin-platform-context.ts`、`plugin-run-preparation.ts` | 召唤、头像、外部运行、插件上下文 |
| prompt flags        | `run-wiring.ts#pluginWiringOf`                                                                                           | 每轮 `promptContext.flags`       |
| prompt dirs         | `host-workspace-context.ts`、`workspace-creation.ts` 经 `workspacePromptDirs`                                            | 工作区打开时的提示词目录         |
| slash commands      | `plugin-command-rpc.ts` 经 `plugin.kernel.commands`                                                                      | App composer 命令表              |
| events/interceptors | Core 旧 registrar 直接写进进程级全局表                                                                                   | replay 与运行拦截                |

`catalogPluginPromptsOf()` 已提供统一 catalog prompt 投影，但当前只是与旧 `state.promptDirs`、旧
`promptFlagsFor()` 合并，不是替代。统一 generation snapshot 也已在 `wiringFactsOf()` 捕获，但 tools、
experts、expert packages、prompt flags 仍在 snapshot 之外读取旧 live boot state。

### 1.2 App 旧管理轨仍是用户可达路径

`bootstrapHost()` 的顺序是：

```text
plugin.list                           -> 新 PluginCatalogRow[]
plugin.kernel.list                    -> 旧 KernelPluginListing
plugin.kernel.commands                -> 旧 command listing，同时触发旧 boot/import
loadTrustedPluginSurfaces(old rows)   -> import /plugin-asset/<id>/ui%2Findex.js
```

这些结果分别进入 `live-state.ts#pluginCatalog/kernelPlugins/pluginCommands`。插件路由再由
`AppPanes.tsx` 同时渲染：

1. `KernelPluginPane`：旧 unknown/changed/trusted、七档 registers、approve/revoke/remove；
2. `PluginCatalogPane`：新 catalog 与隔离 settings surface；
3. `CapabilityPane`：静态 capability 管理面。

旧批准/撤权/移除由 `host-actions.ts` 调用
`plugin.kernel.approve/revoke/remove`，成功后重拉旧 listing 与旧 commands。新 catalog 目前只读；
`PluginCatalogPane` 没有通用 lifecycle action。故旧 Pane/DTO/live-state 不是可先删的展示残留。

### 1.3 旧资源轨仍会把 JS 放进 App realm

`http-face.ts` 仍公开 `/plugin-asset/**`，`plugin-assets.ts` 每次请求都会：

1. `surveyKernelPlugins()` 重读 mutable install root；
2. 重算旧 package digest；
3. 读取 v1 trust ledger；
4. 以 `registers.ui` 决定是否返回 `.js/.mjs`；
5. App 的 `features/capabilities/data/plugin-surface.ts` 对返回 URL 执行动态 `import()`。

这不是历史只读兼容，而是仍在执行第三方旧包。`plugin-asset-e2e.test.ts` 还明确验证模块顶层副作用会
发生，证明它是生产能力，不是遗留 fixture。

统一 `plugin-surface.ts` 已有短期 token、CSP、MIME 闭集、路径边界与 digest 重算，但尚不能作为 K7
终态依据：

- 返回与 URL 中的 `generation` 固定写死为 `1`，没有绑定 registry identity；
- session 只保存 `{pluginId, packageRoot, digest}`，没有保存/复验 exact staged object；
- 签发后每次资源读取只重算 digest，不复验 catalog 当前 state/generation；
- `assertPluginSurfaceControlSession()` 只查 token、plugin id 与 runtime lifecycle，不查 owner generation；
- `available()` 对 management surface 无条件返回 true，因而 approval-required、incompatible、failed、
  unavailable 等状态也能打开；现有测试只覆盖 disabled management，而没有覆盖这些拒绝态；
- disable/revoke/remove 后，既有 token 不会因状态变化主动失效。

### 1.4 新 installed 路径仍没有管理闭环

`native-capability-policy.ts#builtInBlocksOf` 对所有 installed candidate 固定给出
`approval-required`，而且外部 `beforeActivation` 不能覆盖。这个 K3.0 止血正确地保证行为、migration、
expert migration、compat 与动态 enable 均零执行。

但 `PluginRuntimeHost` 当前只公开：

- `disabledPluginIds`；
- `setEnabledPluginIds()`；
- `revoke()`（关闭整个 runtime）。

它没有 digest-bound approve、单插件 revoke、remove、持久 revision 或跨 writer 事务。Host 的
`plugin.list` 也只返回 catalog 静态投影，不提供可执行 management action。因此 K7 若先删旧管理面，用户
安装插件会永久停在 `approval-required`。

## 2. 当前代码分类

### 2.1 仍有真实消费者，不能先删

**Core 旧轨：**

- `src/plugin/{types,manifest,trust,loader}.ts`；
- `src/node/kernel-plugins.ts`；
- `src/composition/kernel-plugins.ts`；
- `src/composition/kernel-plugin-contrib.ts` 中旧 registrar 的 event/interceptor/prompt adapter 部分；
- `src/composition/plugin-experts.ts` 与 `expert-packages.ts` 中由 Host 旧 overlay 消费的部分；
- `src/{plugin,composition}/index.ts` 与 `src/index.ts` 的旧 public exports。

**Host 旧轨：**

- `kernel-plugins.ts`、`kernel-trust.ts`、`plugin-command-rpc.ts`；
- `plugin-assets.ts` 与 `http-face.ts` 的 `/plugin-asset` 分支；
- `main.ts`、`host-options.ts` 的 `pluginTrust` 注入；
- 上文表格中的 run/workspace/summon/platform consumers；
- `control.ts` 的五条 `plugin.kernel.*` 方法。

**App 旧轨：**

- `features/capabilities/{model,data,ui}/kernel-plugin*`；
- `features/capabilities/data/plugin-surface.ts` 的同 realm loader；
- `host-commands.ts`、`host-actions.ts`、`app-flows.ts`、`live-state.ts`、`AppPanes.tsx`、
  `WorkspaceRoutes.tsx`、`AppWorkspace.tsx` 中的旧 state/action/Wire；
- `features/capabilities/data/plugin-slash-commands.ts` 当前仍只读旧 RPC。

### 2.2 历史管理事实，但当前仍错误地参与执行授权

`<home>/users/plugin-trust.json` 的 v1 records 以后只能作为迁移审计事实：旧批准不能继承为新
`toposPlugin` grant，更不能等同 enabled。当前它仍由 Core Node store 写入、由 Host approve/revoke/remove
更新，并同时决定旧 loader 与 `/plugin-asset` 是否执行/返回字节，所以尚未降级成历史 reader。

### 2.3 冻结兼容或新主干仍在消费，必须保留或拆出

以下虽然位于旧命名目录附近，但不是可随 K8 整目录删除的旧轨：

- `plugin/commands.ts`：CLI、新 runtime、Wiki、UI slash 展开仍共享命令解析/冲突算法；
- `plugin/control.ts`：多个 owner 插件与 Host 错误适配仍使用通用 `ControlError/asRecord/requiredString`；
- `pluginPromptFlag` 与 prompt section/order/origin 校验：新 catalog prompt projection 和 owner 插件仍用；
- 通用 `registerModelVisibleEvent/registerRunInterceptor` 与其来源守卫：新 runtime activation 仍调用；
- `protocol/projection-materialization.ts`、`session/{projection,presentation}-materialization.ts`、
  `fork-rebase.ts`：已冻结的持久 receipt/publication/fork 基础设施；
- plugin-contract ownership proof、plugin-runtime ownership registry/reconciliation 与 compat capsule 捕获。

最终 K8 必须先把这些纯原语从 `kernel-*` 模块图中切开或保留稳定出口；不能让 Host/CLI/App 各复制
一份命令、prompt 或 control 判据。

### 2.4 当前无生产消费者的脚手架

`topos-host/src/plugin-generation-projection.ts#materializeHostPluginGeneration` 目前只被自身测试和
`src/index.ts` export 引用；Host 生产代码零调用。它是待 Wire 的 K4/K5 前置 facade，不是“统一消费已
完成”的证据。若下一片不用它，应删掉而不是长期维持第二个投影入口；若使用，则所有 Host consumer
必须拿同一个 materialized object，不能继续直接热读 `snapshot.registry`。

K2 已删除的两个测试反读 getter 未发现生产回流；除此之外，本轮没有发现可绕开依赖直接物理删除的
Core/Host/App 大块旧轨。

## 3. 静态 prompt / surface 与 K7、K8 的边界

- `user-prompt.ts#hostPromptDirs()` 提供用户级 `desktop/prompts`，是平台用户资产入口，不是
  `toposKernel` fallback；K7/K8 不应误删。
- `kernel-plugins.ts#workspacePromptDirs()` 当前混合 `hostPromptDirs + legacy promptDirs + catalog dirs`。
  K5 应删除中间的 legacy 输入并把 catalog generation 固定到 workspace open；函数本身仍可能作为组合根
  adapter 保留。
- Core 内置领域无关 prompt sections 属于平台协议/运行时，不属于 `toposKernel` 删除范围。
- App 的 `CapabilityPane`、`knownPackageNames` 过滤与若干静态 route/surface 是 8.6 的迁移对象；它们仍有
  真实消费者，且依赖各 owner 页面迁出，不能借 K7 删除旧 kernel pane 时一并清除。
- App 的 catalog-driven `PluginSurfaceHost` 是 K7 正路；旧 `loadPluginSurfaces()` 同 realm loader 才是
  K7 必须物理删除的第二轨。

## 4. 可直接交给实施代理的前三个非 UI 切片

三片都不修改 React/UI。N1 与 N3 可并行；N2 依赖 N1。

### N1：K3.1 Runtime-only installed approval 状态机

**范围与文件**

- 新增 `packages/topos-plugin-runtime/src/installed-approval-store.ts` 与
  `installed-lifecycle.ts`（名称可按现有 runtime 目录习惯微调）；
- 修改 `host-runtime-contract.ts`、`host-runtime.ts`、`filesystem-host.ts`、`index.ts`；
- 镜像新增 `packages/topos-plugin-runtime/test/installed-approval-store.test.ts` 与
  `installed-lifecycle.test.ts`。

**Green 边界**

- approval record 绑定 `{pluginId,digest,revision}`；approve 后仍 disabled，enable 才 load；
- digest 变化回到 approval-required；revoke/enable/remove 串行且响应晚于 reconcile/drain；
- remove 针对 discovery 捕获的 exact staged source，不按请求时重新解析 mutable path；
- v1 ledger 仅导入审计 tombstone，不生成 grant、不 enable；坏 ledger fail-closed；
- 不修改 Host/App，先通过注入 port 证明两个 runtime 实例竞争时只有一个 revision 获胜。

**变异**

旧 record 当 grant、approve 顺带 enable、响应早于 reconcile、digest 变化沿用 grant、last-write-wins，五项
分别使对应用例变红。

### N2：K7 Host-only 通用 management RPC 与单 revision catalog 响应

**依赖：N1。范围与文件**

- 新增 `packages/topos-host/src/plugin-management-rpc.ts`；
- 修改 `plugin-catalog-rpc.ts`、`control.ts`、`main.ts`；
- 新增 `packages/topos-host/test/plugin-management-rpc.test.ts` 与真实 daemon Wire；
- 暂不删除 `plugin.kernel.*`，暂不修改 App；旧方法只服务旧轨，禁止代理或双写新状态。

**Green 边界**

- `plugin.approve/enable/disable/revoke/remove` 全部只调用 N1 的 runtime port；
- 每次返回同一 reconcile 后 revision 的 catalog row，包含 digest/state/code/reason，不让调用方“动作返回一
  版、随后 list 又是另一版”；
- installed approve 不 import，enable 才 import；disable/revoke/remove 返回前旧 generation 已不可租用；
- bundled policy 与 installed grant 分开，App 传入路径/native 权限/manifest 内容一律无效。

**变异**

让 approve 调 enable、让响应早于 drain、接受 stale revision、从 RPC params 读取 path、revoke 后保留旧
generation，五项分别红。

### N3：K8.1 Contract/Runtime 声明式 compat 解释与持久 materialization Wire

**可与 N1 并行。范围与文件**

- 在 `packages/topos-plugin-contract/src/` 新增闭合的 compat program schema/parser/纯解释器；
- 在 `packages/topos-plugin-runtime/src/` 新增从 verified ownership + captured capsule 到 materialization
  plan 的编排；复用现有 `compat-capsule.ts`、ownership registry 与 Core canonical digest/receipt；
- Core 只接收通用 plan/receipt，不新增 kernel 专用 loader 或领域 kind；
- 先以 synthetic event Wire，不碰 Host/App 展示。

**Green 边界**

- JSON Pointer 只走 own property；显式 `none`；规则 kind 穷尽；未知 kind/未知闭合字段 fail-closed；
- program、规则数、pointer 深度、输出 bytes/blocks 均有硬上限；字符串不得成为待执行代码，也不得制造
  source event 中不存在的模型文本；
- claim owner/version/digest、capsule identity 与 target event digest 全部匹配才可追加 receipt；
- 缺 receipt 的 verified claim 保持 pending，不调用 live projector 兜底；fork/import 共用既有 rebase。

**变异**

把 inherited property 当 own、未知 kind 当 none、去掉资源上限、放开 fabricated string、缺 receipt 调 live
projector，五项分别红。

## 5. 后续串行顺序

前三片之后仍须按以下顺序收口，不能越级宣告完成：

1. K5 把 Host tools/prompts/experts/expert packages/commands/events/interceptors 全部改读同一个
   materialized generation，随后删除 `kernel-plugins.ts` 的执行/registry state；
2. 加固 `plugin-surface.ts`：真实 owner generation、staged object、每次请求复验 state/generation，
   management 只允许 trusted-but-disabled，disable/revoke/remove 立即失效旧 token；
3. App 再切到 N2 的统一 management contract，删除 kernel DTO/Panes/live-state/旧 RPC 调用与同 realm
   `loadPluginSurfaces()`；同步删除 tools 下已消失文件路由；
4. Host 删除 `kernel-trust.ts`、`plugin-command-rpc.ts` 旧来源、`/plugin-asset` 与五条
   `plugin.kernel.*`；v1 ledger 只剩一次迁移 reader；
5. compat publication 全纵切通过后，K8 才删除 Core parser/trust/loader/discovery/registrar 和旧 exports，
   并检查实际发布 `.js/.d.ts` 与 affected-test/build routes；
6. 8.6 另行删除静态 capability/prompt/surface 表；它不是 K7/K8 的附带清理。

## 6. 删除门禁与验证清单

- Host executable `toposKernel` sentinel：run、workspace open、command list、expert/summon、asset 请求均零
  import；恢复任一 `kernelPlugin*Of` 或旧 boot import 必须红。
- App AST/传输门禁：production source 不含 `plugin.kernel.*`、`KernelPlugin*`、`/plugin-asset` 或旧
  dynamic import；tools 的 module/management target 不引用已删文件。
- Core source/export/dist 门禁：不含旧 parser/trust/loader/discovery/registrar symbol；通用
  `plugin-commands`、`plugin-control`、receipt/fork API 仍可由现有消费者构建。
- surface 生命周期：批准后 source 改变、disable、revoke、remove、generation replacement 均让旧资源与
  control token fail-closed；approval-required/incompatible/failed 不执行 management JS。
- 历史回放：合法 proof/capsule/receipt 在 owner disabled/uninstalled 时字节等价；proof/capsule/receipt
  缺失或冲突明确 pending/conflict，绝不恢复旧可执行 loader。
- 空 catalog：Host/App 启动、workspace、run、plugin page 均为空闭集，不从旧目录补位。
