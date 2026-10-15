# 平台协议、目录与 Host 通用运行时诊断

> 诊断基线：`feat/unified-plugin-boundary` / `87b4a4d9`（PR #234）。
> 本文只记录任务 0、1、2、3、8、9 的现状和后续施工断点，不是完成声明，也不替代
> `tasks.md` 或 `migration-ledger.md`。

## 结论

当前仓库已经建立并接入了新的 `toposPlugin` 目录、统一候选管线、进程级激活事务、贡献表、
发行 catalog staging，以及若干 Host 通用投影。但生产系统仍同时保留旧 `toposKernel` 运行时、
capability block 控制面和大量按具体插件编译的 Host/CLI/App 装配。根因不是单个漏接，而是**新管线只
接管了部分贡献，旧管线仍拥有授信、安装插件、专家/命令/提示词、能力启停和大批领域运行时**。

因此：

1. `toposPlugin` 与 catalog 已经是随发行插件的有效入口，但不是唯一入口；
2. installed discovery 能枚举和摘要包，却没有接入统一的授信、批准后激活、禁用、撤权、移除状态机；
3. `PluginRegistrar` 只有进程级注册，四层 activation scope、epoch 绑定的平台注册句柄和 drain deadline
   尚不存在；
4. core 仍公开并实现旧 loader/trust/manifest，同时仍拥有 work/subagent/team/artifact/memory 等冻结
   v1 领域 codec、联合类型、投影分支和路径字段；
5. Host/CLI/App 的 package metadata、源码、测试、gallery、alias 仍直接依赖具体 manifest 包；
6. 现有“零侵入门禁”只扫描一个手写的已迁插件子集，不扫描四个公共 API 包、依赖闭包、构建 staging，
   也不执行删包构建与最终产物物理边界验证；
7. legacy ownership catalog、compat capsule、projection/presentation receipt、publication gate 这条完整
   历史兼容链尚未开始实现。

任务父框保持未勾是正确的。少数子项已经实现但未勾，见下表。

## 根因与关键断点

### A. 两套生产插件运行时仍并存

- 新路：`packages/topos-plugin-runtime/src/filesystem-host.ts` → `host-runtime.ts` →
  `candidate-pipeline.ts` → `activation.ts`。Host 在 `packages/topos-host/src/main.ts` 的
  `startFilesystemPluginRuntimeHost()` 调用中启用，CLI 在 `packages/topos-cli/src/cli.ts` 启用。
- 旧路：`packages/topos-core/src/plugin/{manifest,loader,trust,control,types}.ts` 与
  `packages/topos-core/src/composition/{kernel-plugins,kernel-plugin-contrib}.ts` 仍由 core 根入口转出；
  Host 的 `packages/topos-host/src/kernel-plugins.ts`、`kernel-trust.ts`、
  `plugin-command-rpc.ts` 和 `control.ts` 的 `plugin.kernel.*` 方法仍在线；CLI 的
  `packages/topos-cli/src/commands/runtime-plugins.ts` 仍调用 `bootKernelPlugins()`。
- 旧路不是文档残留。`packages/topos-host/src/run-wiring.ts` 仍调用
  `kernelPluginExpertsOf()`、`kernelPluginPromptFlagsOf()`、`kernelPluginToolsOf()`；工作区提示词又通过
  `workspacePromptDirs()` 读旧注册表。
- `@topos/plugin-contract` 虽拒绝 `toposKernel`，core 旧 parser/loader 仍接受它；Host、CLI、core 的
  多份测试 fixture 仍生成 `toposKernel` 包。两套解析器的裁决相互矛盾。

### B. capability block 已改成 manifest 投影，但生命周期没有迁移

- `packages/topos-host/src/host-capabilities.ts` 的 `capabilityBlocksFromManifests()` 已不手写具体插件表，
  这是已实现的通用投影。
- 但 `packages/topos-host/src/capability-rpc.ts` 仍把 `capability.list/set/set-model` 作为独立产品概念，
  持久化 `capabilities/disabled.json`，并只对后台服务调用 `setPluginBackgroundServicesEnabled()`。
- `startFilesystemPluginRuntimeHost()` 启动时没有读取这份 disabled 状态；bundled 插件按
  `manifest.capability.defaultEnabled` 全部激活。之后拨开关不会撤销工具、提示词、control、slot、surface
  或 registration handle，也不会重跑 activation transaction。它只改变运行物化时的筛选和后台服务。
- `CAPABILITY_BLOCKS` 常量本体已从生产源码消失，但兼容概念和控制面没有退役。任务 3.2/8.6 不能因
  “表由 manifest 生成”而关闭。

### C. 注册器只有进程作用域；epoch 没有保护实际调用

- `packages/topos-plugin-runtime/src/scope.ts#createScopeEpoch` 和
  `test/activation.test.ts` 的“作用域失效后旧句柄 fail-closed”证明 epoch 原语存在。
- `packages/topos-plugin-runtime/src/activation.ts#activatePlugin` 只创建 `process` scope；
  `PluginRegistrar.register()` 返回的 `RegistrationHandle.scope` 又由 `registration()` 固定成
  `{kind:'process', id: plugin.id, epoch:0}`，不是同一个 epoch controller 的捕获句柄。
- registry 记录只保存 `{plugin,kind,id,value}`，消费 `value` 时不调用 `assertActive()`。epoch 只保护
  “撤销后再次注册”，不保护迟到的 tool/control/slot/background 调用。
- `@topos/plugin-node-api` 没有 `onWorkspace/onSession/onRun` registrar，也没有四层 context 生命周期。
  当前 workspace/run 贡献是进程表里的普通工厂，由 Host/CLI 自行物化；这不是任务 1.4/3.1/3.6 要求
  的四层 activation scope。

### D. manifest schema 有严格外壳，但协议兼容和静态安全事实不完整

- 已有：`packages/topos-plugin-contract/src/manifest.ts` 拒绝大部分未知语义字段、限制入口路径、解析依赖、
  surface、migration；`test/manifest.test.ts` 有对应证据。
- 未接线：`negotiatePluginProtocol()` 只在 `test/compatibility.test.ts` 被调用。discovery、catalog parser、
  loader 与 activation pipeline 均不调用它，故不支持的主版本仍可能执行入口。
- manifest 尚无 design 要求的 `compat.entry`、`ownedLegacyEventTypes`、配置 schema/secret slots、原生能力、
  presentation materializer 对账等字段；`declares.tools/prompts/events/...` 多数仍是 `unknown[]`，只抽取
  `id`，没有严格 descriptor schema。
- `protocol 1.x` 的高 minor 并没有“宿主认识字段组合”的协商层；当前行为只是 parser 认识什么就收什么。

### E. installed discovery 不等于 installed 生命周期

- `packages/topos-plugin-runtime/src/installed-discovery.ts` 已实现确定目录扫描、完整树摘要、符号链接拒绝、
  延迟入口加载，且强制 `defaultEnabled:false`。这是任务 2.4 的“发现/完整性”部分。
- `packages/topos-plugin-runtime/src/host-runtime.ts` 没有 trust store、approved digest 或
  `approval-required/changed/revoked` 判定；installed 候选默认永不激活，Host 又没有统一
  `plugin.approve/enable/disable/revoke/remove` 方法。
- 实际 installed 授信仍由旧 `core/plugin/trust.ts` + Host `kernel-trust.ts` + CLI
  `commands/plugin-trust.ts` 承担，操作的是 `toposKernel` 包，不是新 candidate。
- bundled/installed 已进入同一 `PluginCandidate` 形状（任务 1.9/2.5 的一部分），但来源一致性只覆盖
  激活函数；信任、启用、更新、撤权、移除和 scope 回收仍不一致。

### F. 发行 catalog 已能 staging，但最终物理隔离被平台直接依赖破坏

- 已有：唯一策略 `distribution/topos-plugin-bundles.json`；
  `workspace-catalog.ts#stageWorkspaceBundledPluginCatalog`；生产依赖闭包 staging 与摘要；desktop 独立
  `src-tauri/plugin-catalog` 资源根；`TOPOS_PLUGIN_CATALOG_ROOT` 交给 sidecar。
- `topos-host/package.json`、`topos-cli/package.json`、`topos-app/package.json` 仍声明多个具体
  manifest-bearing 插件依赖。`build-sidecar.mjs#runtimeWorkspacePackages()` 又从 Host 依赖闭包铺包，
  所以这些插件代码同时可进入 platform sidecar `node_modules` 与 plugin-catalog。
- `build-sidecar.mjs` 的注释和 `SIDECAR_PACKAGES` 仍把“能力块插件”作为 Host 直接依赖来处理；
  这直接阻塞任务 2.6a/9.1a 的唯一 catalog root 判据。
- catalog 还没有 `compat/legacy-ownership-catalog.json`、签名或 portable proof。

### G. 历史兼容与两阶段 receipt 尚无实现

以下设计关键词在生产代码中无实现命中：`legacy-ownership-catalog`、`ownedLegacyEventTypes`、
`projection.materialized`、`presentation.materialized`、`targetEventDigest`、
`PROJECTION_MATERIALIZATION_CONFLICT`、published-through/publication gate、legacy tool owner tombstone。

core 仍以旧 switch 保持行为：

- `packages/topos-core/src/protocol/{work,subagent,member}.ts`；
- `packages/topos-core/src/protocol/events.ts` 的闭合联合和模型可见表；
- `packages/topos-core/src/session/{types,replay,model-visible}.ts`；
- `packages/topos-core/src/observability/{replay,stats,segments,types}.ts`；
- `packages/topos-core/src/scope/home.ts` 的 `skills/workflows/teams/library` 路径字段。

任务 2.3a、3.8a、3.8b、3.11、3.11a/b/c/d/e 互相依赖：不能先删 core switch，再补 ownership/receipt；
也不能先让 installed manifest 自报旧 owner。正确顺序必须是发行 proof → append-only claim → compat
receipt → publication gate/fork remap → 删除 core 领域分支。

### H. 平台门禁只覆盖已手工宣布关闭的插件

- `packages/topos-plugin-acceptance/test/package/platform-plugin-ownership.test.ts` 的
  `MIGRATED_PLUGIN_PACKAGES` 只手写 7 个包，assistant-channels 又用第二份手写标识表；26 个 manifest 包
  没有从工作区自动派生全量词典。
- 该测试只扫五个平台包文本树；没有覆盖四个公共 API 包、manifest-free 生产依赖闭包、构建脚本复制
  闭包、metadata、staging 和最终 platform artifact。
- `@topos/plugin-runtime/test/dependency-graph.test.ts` 直接使用 `@topos/plugin-work/team/wiki` 正式 id，
  已违反“公共 API 包测试只用无业务语义 synthetic fixture”的最终门禁。
- Host/CLI/App 的 dependency audit 当前反而把具体插件列入允许白名单；它们守的是旧架构，不是本
  change 的完成边界。
- 没有真正的“移除所有 manifest-bearing 包后 core/host/app 构建”用例，也没有最终产物重复字节扫描。

## 任务逐项核对

### 任务 0：基线与证伪用例

| 子项 | 状态                             | 证据与判断                                                                                                                                                               |
| ---- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0.1  | 部分实现，父框不应勾             | `migration-ledger.md` 已存在并有扫描计数，但主体是一插件一行的摘要，不是“每个引用和影子实现逐行”账；计数仍是 2026-10-01 基线，且平台树当前仍大量直连。                   |
| 0.2  | 真正未实现                       | 只有手写已迁子集的文本扫描；无 AST import/re-export/dynamic import、四 API 包/依赖闭包/metadata/staging 扫描。                                                           |
| 0.3  | 部分实现                         | synthetic 插件可由 catalog 激活、CLI 命令/部分 Host 贡献可 Wire；尚无单一夹具覆盖发现→批准→启用→运行→禁用→卸载、UI surface、全部所有权回收。                             |
| 0.4  | 已实现核心候选一致性，但验收不足 | `candidate-pipeline.test.ts` 对 bundled/installed 复用同一激活；未覆盖来源各自 trust/enable/remove 后的贡献集合一致性。                                                  |
| 0.5  | 部分实现                         | `activation.test.ts` 验证进程贡献逆序回收，后台控制器有停启；workspace/session/run 与 surface、在途调用、epoch 迟到调用未覆盖。                                          |
| 0.6  | 真正未实现                       | ledger 没有为每个插件逐项列全工具/事件/配置/UI/后台/原生能力和每个旧调用点。                                                                                             |
| 0.7  | 部分实现                         | `plugin-runtime/test/host-runtime.test.ts` 和 acceptance `empty-catalog.test.ts` 覆盖空 catalog；未做具体插件包不可解析后的 core/host/app 构建，App 仍直接依赖多个插件。 |
| 0.8  | 真正未实现                       | 没有从全部 manifest+ledger 派生的整个平台/依赖闭包/最终产物领域字节扫描。                                                                                                |
| 0.9  | 部分实现                         | 部分已关闭插件测试迁入 acceptance/plugin 包；App gallery、Host/CLI tests、Vitest alias 仍大量引用 work/team/pet/external-agent 等正式插件。                              |

### 任务 1：统一插件协议

| 子项  | 状态                          | 证据与判断                                                                                                                                   |
| ----- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.0   | 已实现且已勾                  | 四包存在，package dependency 方向基本符合 §3.1。                                                                                             |
| 1.1   | 已实现主要 Red/Green          | contract/runtime 已有 manifest、依赖图、来源、激活测试；缺少 compat/config/presentation 等后续 schema 的 Red。                               |
| 1.2   | 部分实现                      | `toposPlugin` parser 与正式包 manifest 已建立；旧 core `toposKernel` 身份、Host/CLI loader 仍在线，故“唯一”未实现。                          |
| 1.3   | 已实现进程级最小版本          | `PluginRegistrar.register()` 返回 owner handle，激活失败逆序回收；handle 未绑定可调用 epoch，注册面仍是 string/unknown。                     |
| 1.4   | 真正未实现                    | 只有 `createScopeEpoch` primitive；没有 process/workspace/session/run activation tree 和实际能力句柄校验。                                   |
| 1.5   | 已实现进程激活事务            | `activation.test.ts` 覆盖后续注册失败逆序撤销；尚未包含跨四层发布、声明安全关键项和原子 registry swap。                                      |
| 1.6   | 表面实现、生产未接线          | parser 严格未知字段，helper 能拒不同 major；loader/pipeline 不调用版本协商，且 schema 多处仍为 `unknown[]`。                                 |
| 1.7   | 真正未实现                    | 未发现 bundled 下层 context 缓存 lint/扫描与四层迟到回调契约；installed 也没有真实 epoch capability handle。                                 |
| 1.8   | 部分实现                      | runtime 主体不按正式插件 id 分支；公共包测试仍使用正式 id，node-api 里若干单消费者 API 尚未通过非插件性审计。                                |
| 1.8a  | 真正未实现                    | core `src/plugin/**`、`composition/kernel-plugin-contrib.ts`、`kernel-plugins.ts` 均存在且从根入口导出。                                     |
| 1.9   | 已实现候选形状与共用 pipeline | `host-runtime.ts` 合并 bundled/installed 为 `PluginCandidate` 后进入 `activateCandidates()`；installed 因无统一授权启用仍不能完成实际 Wire。 |
| 1.10  | 真正未实现                    | 无导出级消费者审计；Host/App/CLI 仍保留大量单插件“公共”出口和 wrapper。                                                                      |
| 1.11  | 真正未实现                    | 四 API 包与 manifest-free 依赖闭包没有同等级 gate；没有 shared reducer 变异。                                                                |
| 1.11a | 真正未实现                    | metadata、构建复制、发行 staging 的 manifest-free 资产闭包未纳入；没有 shared-assets 变异。                                                  |
| 1.12  | 真正未实现                    | tool 声明仍是 `unknown[]`；没有严格 title/icon/presentation schema、owned materializer、冻结 tool receipt 和 app 静态文案表最终删除。        |

### 任务 2：目录、发现与打包

| 子项 | 状态                       | 证据与判断                                                                                                                                         |
| ---- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1  | 已实现主要目录 Red/Green   | bundled catalog、dependency graph、workspace staging 测试覆盖确定性、重复 id、环、缺依赖、版本不匹配。                                             |
| 2.2  | 已实现                     | `distribution/topos-plugin-bundles.json` 是唯一发行选择输入；但平台直接依赖仍形成第二套物理选择结果。                                              |
| 2.3  | 已实现 catalog 生成核心    | `generateWorkspaceBundledPluginCatalog()` 从策略与 manifest 生成；desktop 已调用 staging。                                                         |
| 2.3b | 已实现且已勾               | runtime dependency staging、共享摘要、源 `node_modules` 离线加载测试已存在。                                                                       |
| 2.3a | 真正未实现                 | 无 legacy ownership catalog、签名、proof 导入和 tool/event owner claim。                                                                           |
| 2.4  | 部分实现                   | installed 扫描、摘要、符号链接防线已实现；信任状态、已批准摘要、变更重批、禁用态装载/management 生命周期未接入新 runtime。                         |
| 2.5  | 部分实现                   | 排序与依赖图共用；权限、trust、enable、drain 顺序仍分成新/旧两路。                                                                                 |
| 2.6  | 部分实现                   | desktop 校验 catalog 入口和 surface 资源；CLI 发行产物和所有目标平台的统一缺失资源失败尚未形成一条门禁。                                           |
| 2.6a | 真正未实现，受平台直连阻塞 | 独立 catalog root 已有，但 Host/CLI/App 直接依赖插件，sidecar platform `node_modules` 仍可含插件字节；无最终 d.ts/map/chunk/staging 重复字节扫描。 |
| 2.7  | 已实现来源选择核心         | Host/CLI 都读 `TOPOS_PLUGIN_CATALOG_ROOT`，desktop 从同一策略 staging；组合根仍静态 import 多个插件，故不能关闭完整 Wire。                         |

### 任务 3：Host 通用运行时

| 子项    | 状态                                | 证据与判断                                                                                                                                                                     |
| ------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3.1     | 部分实现                            | `host-runtime.test.ts` 覆盖 discover/activate/revoke；无 drain、deadline、workspace/session/run scope、重启恢复。                                                              |
| 3.2     | 部分实现                            | 新 registry 已承载已迁贡献；`run-wiring.ts`、旧 kernel registry、capability 控制面和具体插件装配仍存在。                                                                       |
| 3.3     | 部分实现                            | tool/prompt/control/background/run/slot 等已有 owned registry；模型/UI/presentation/config/receipt 对账未完整，多个 Host 专属拼装仍在。                                        |
| 3.3a    | 部分实现，后续设计已替代原文件归属  | identity-neutral supervisor 已迁入 node-api/node，Host 有 `createPluginProcessScope()`；真正三消费者 Wire 未完成，MCP/pet 尚未统一消费，external-agent 仍有 Host/CLI runtime。 |
| 3.4     | 部分实现                            | `extension-slots.ts` 和 provider catalog Wire 已有；work executor 等关键槽仍由 Host 直接 import/组装。                                                                         |
| 3.5     | 真正未实现                          | 只有 `plugin.list`、`plugin.call`；统一 enable/disable/approve/revoke/remove/subscribe 缺失，旧 `plugin.kernel.*` 与 `capability.*` 仍在。                                     |
| 3.6     | 真正未实现                          | 无 generation 原子失效、draining deadline、disabled-with-leaks/outcome-unknown 状态机；后台服务停启不等于整插件 drain。                                                        |
| 3.7     | 已实现基础隔离                      | candidate pipeline 允许无依赖插件继续激活并给结构化 outcome；Host 各生命周期阶段的隔离/诊断仍不完整。                                                                          |
| 3.8     | 部分实现且被 3.8a/3.8b 后续设计收窄 | 现有 event contribution 仍注册 core projector 并用 fabricated string guard；新要求是写入时封存 operation/none，不能把 registry projector 当最终实现。                          |
| 3.8a    | 真正未实现                          | 无内联完整 generic projection schema/write path；core 仍按事件类型和在线 registry 投影。                                                                                       |
| 3.8b    | 真正未实现                          | SessionLog 仍缺两阶段 receipt publication gate 与 pending recovery。                                                                                                           |
| 3.9     | 真正未实现                          | Host 仍有大量具体插件 import/id/领域描述与模型/能力兼容层。                                                                                                                    |
| 3.9a    | 真正未实现，受各插件迁移阻塞        | external/team/work/memory/MCP/assistant/library/pet 等文件族仍大量存在；assistant-channels、automation 等已关闭纵切不应回退。                                                  |
| 3.10    | 真正未实现                          | CLI/Host package metadata 与生产源码仍具体化多插件内部贡献。                                                                                                                   |
| 3.11    | 真正未实现，受 compat 基础设施阻塞  | core frozen v1 codec/type/projector/path 仍在；必须先完成 2.3a、3.11a/b/e。                                                                                                    |
| 3.11a-e | 真正未实现                          | compat receipt、append-only owner proof、installed 自报限制、legacy tool tombstone、fork seq remap 均无生产实现。                                                              |
| 3.12    | 部分实现                            | 独立 migration entry、selector、单文档原子写和 receipt barrier 已有；完整跨源 saga、secretWrites、崩溃续跑和降级未完成。                                                       |
| 3.12a   | 部分实现                            | locator/selector 与跨进程锁已有最小实现；全局 claims 归并、字段级 CAS cleanup barrier 未完成。                                                                                 |
| 3.13    | 真正未实现/仅个别插件试点           | 没有完整 disabled/config/model/app-local 路由偏好迁移和 app 离线 pending 语义。                                                                                                |
| 3.14    | 真正未实现                          | 未发现 generation/connection epoch AppEffectPort、desired state/tombstone/ack/所有权转移实现。                                                                                 |

### 任务 8：提供方迁移与旧轨删除

| 子项 | 状态                                                   | 证据与判断                                                                                                           |
| ---- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| 8.1  | 已实现但父框未勾                                       | canva/feishu/github 均有 `toposPlugin`；Feishu 双槽注册与消息实现已归所有者，ledger 为 0/0/0/0/0。                   |
| 8.2  | 已实现但父框未勾                                       | netease/notion/tencent-meeting 均有 manifest、统一槽和所有者测试，ledger 关闭。                                      |
| 8.3  | 已实现但父框未勾                                       | wecom/weixin 统一 manifest + assistant-channel slot，平台静态引用归零。                                              |
| 8.4  | 已实现主要 provider 验收但 scope 回收仍受 1.4/3.6 阻塞 | 入口/槽/失败隔离/变异已有；统一四层回收语义尚无底座。                                                                |
| 8.5  | 真正未实现                                             | provider wrapper 多数已删，但全仓旧 `toposKernel` loader/trust/control 仍在线；不能只按 provider 包归零关闭。        |
| 8.6  | 真正未实现                                             | 具体静态 prompt 列表大幅收缩、surface 部分目录化；capability 兼容控制面、Host prompt 常量、App/Host 旧插件装配仍在。 |
| 8.7  | 真正未实现                                             | 新 `toposPlugin` 与旧 `toposKernel`/capability 路径仍双轨。                                                          |
| 8.8  | 真正未实现                                             | `packages/topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md` 仍明确生成并讲解 `toposKernel`。            |

### 任务 9：门禁、变异与验收

| 子项 | 状态           | 证据与判断                                                                                                            |
| ---- | -------------- | --------------------------------------------------------------------------------------------------------------------- |
| 9.1  | 部分实现       | 有 dependency audit 和已迁子集文本 gate；未覆盖全部 manifest 包、AST/dynamic/re-export、整包目录和唯一策略入口。      |
| 9.1a | 部分实现       | 空 catalog 运行有测试；删包构建与平台产物无领域字节缺失。                                                             |
| 9.1b | 真正未实现     | 四 API 包与 manifest-free 静态依赖闭包没有三重门禁。                                                                  |
| 9.2  | 部分实现       | 正式插件普遍已有 manifest/activation 入口测试；没有自动枚举 26 包并要求 lifecycle/ownership 测试的反向 gate。         |
| 9.3  | 部分实现       | 多个 synthetic 纵切分散存在；没有一个 installed fixture 覆盖工具、提示词、设置、surface 和零平台 diff。               |
| 9.4  | 部分实现       | migration ledger 记录大量局部手工变异；发现、统一依赖、activation rollback、四层回收、UI 隔离、目录生成尚无完整总表。 |
| 9.4a | 部分实现       | 已做若干正式 id 回流变异；type-only、re-export、事件名、复制 reducer 四类系统性变异未建立。                           |
| 9.5  | 未执行最终验收 | 当前平台边界明显不满足，不能跑全仓绿后冒充架构完成。                                                                  |
| 9.6  | 部分实现       | desktop/sidecar 打包契约已有；最终 CLI+macOS+Windows smoke 尚未在单轨完成后执行。                                     |
| 9.7  | 真正未实现     | local-host/remote-host 同 app 协议验收属于 2A/4/5，当前平台运行时没有完整 remote-host/surface endpoint。              |
| 9.8  | 未到执行条件   | 需待所有 blocker 清零后独立评审。                                                                                     |

## 实施分批顺序

以下批次按依赖顺序排列。每批都要求独占实现代理从本文零上下文起步；同一批内部只在标注的包边界
并行，shared 热点不得并行编辑。

### P0：建立真实的全量边界门禁与可执行 ledger

目标：先让任务 0/9 的测试能准确列出全部现存违规，不再靠手写“已迁插件”列表。

- 精确文件/符号：
  - 重构 `packages/topos-plugin-acceptance/test/package/platform-plugin-ownership.test.ts`，从 workspace
    manifest 自动枚举全部 `toposPlugin` 包与字段；
  - 新增独立架构验收工具，扫描五平台包、四 API 包、manifest-free 生产依赖闭包、metadata/build/staging；
  - 为 import/type-only/dynamic/re-export 建 AST gate，为领域字节建 manifest+ledger 词典；
  - 补删包构建、空 catalog shell、最终 platform/plugin-catalog 物理根 gate；
  - 更新 `migration-ledger.md` 必须由另一批按每个违规逐行关闭；本诊断代理不改 ledger。
- Red：向 `@topos/plugin-runtime` 测试放正式 id、向 API 包复制 synthetic reducer、向 platform metadata
  放正式依赖时，新 gate 分别精确报错；当前仓库扫描应输出真实未关闭清单。
- Green：测试设施本身只使用无业务语义 fixture；允许迁移期以机器生成 baseline/逐行 ledger 对账，而
  最终 strict 模式要求零违规。
- Wire：根级或 acceptance 包脚本必须实际运行该 gate；不能只导出扫描函数。
- 变异：type-only import、dynamic import、re-export、复制 reducer、shared-assets prompt、platform
  node_modules 重复插件字节各做一次，记录精确红测后逐字节还原。
- 验证：
  - `pnpm --filter @topos/plugin-acceptance test -- test/package/platform-plugin-ownership.test.ts`
  - `pnpm --filter @topos/plugin-acceptance typecheck`
  - 新增的删包/产物脚本对应定向命令
  - `pnpm --filter @topos/plugin-acceptance lint`

### P1：补全 contract/runtime 的严格协议、统一 installed 信任与四层 activation

目标：让新 runtime 真正成为可批准、可启停、可 drain 的唯一状态机，再切旧路。

- 精确文件/符号：
  - `topos-plugin-contract/src/{types,manifest}.ts`：严格 tool/prompt/event/background/slot descriptor，
    compat/config/native/presentation 声明，协议协商入口；
  - `topos-plugin-runtime/src/{installed-discovery,host-runtime,candidate-pipeline,activation,scope,
contribution-registry}.ts`：trust verdict、批准摘要、四层 scope tree、generation/epoch、staging registry
    原子发布、drain deadline；
  - `topos-plugin-node-api/src/index.ts`：按 design 收敛 registrar/lifecycle context；清理只服务单插件的
    shared API，或补出第二个真实生产消费者证据。
- Red：不支持 major 不执行入口；installed 未批准/摘要改变不执行；批准后仍 disabled；enable 激活；
  disable 先 epoch 失效再逆序回收；workspace/session/run 关闭只回收下层；迟到 tool/control/slot 调用
  `SCOPE_EXPIRED`；激活任一步失败不污染 live registry。
- Green：组合根只提供 trust store、时钟、deadline 和平台 capability；runtime 拥有唯一状态机。
- Wire：Host/CLI 都使用同一 `PluginRuntimeHost` 的 approve/enable/disable/revoke/remove/list/call/subscribe；
  不再分别读取旧 trust/disabled 账本。
- 变异：跳过协议协商、批准即启用、摘要变化仍信任、先 dispose 后 epoch、漏撤销一项贡献，各自必须有
  精确失败用例。
- 验证：
  - `pnpm --filter @topos/plugin-contract test && pnpm --filter @topos/plugin-contract typecheck`
  - `pnpm --filter @topos/plugin-runtime test && pnpm --filter @topos/plugin-runtime typecheck`
  - `pnpm --filter @topos/plugin-node-api test && pnpm --filter @topos/plugin-node-api typecheck`
  - `pnpm --filter @topos/plugin-contract lint && pnpm --filter @topos/plugin-runtime lint && pnpm --filter @topos/plugin-node-api lint`

### P2：建立 legacy ownership proof、compat receipt 与 publication gate

目标：先让历史兼容可脱离 core，再迁出 frozen v1 领域代码。该批是 3.11 的硬前置。

- 精确文件/符号：
  - catalog generator 增 `plugin-catalog/compat/legacy-ownership-catalog.json` 与签名验证；
  - contract/node-api/runtime 增受限 `compat.entry`、精确 `ownedLegacyEventTypes`、event/tool append-only claim；
  - core 会话层增 generic `projection.materialized` / `presentation.materialized` identity、冲突检测、
    fork/import seq remap 和 publication gate；
  - Host 只编排 proof 导入、capsule 获取与 pending recovery，不保存官方映射。
- Red：fresh profile 先发现恶意 installed owner；无 proof 导入；同 identity 不同 receipt；receipt 第二次
  append 失败；subscriber 提前看到裸事件；fork replace boundary 未映射；卸载后 tool/event id 被复用。
- Green：发行 proof 先于 installed discovery；冻结 value bytes 不变；receipt 全齐才发布；冲突一律
  fail-closed。
- Wire：真实旧会话经 catalog proof + owning compat capsule 重放；移除 owning runtime 后仍按已封存
  receipt 重建；缺 capsule 明确 pending。
- 变异：把 claim 来源改为 manifest 自报、receipt last-write-wins、首次 append 即 emit、fork 复制父 seq，
  四项都必须被杀死。
- 验证：core 协议/会话定向测试、plugin-runtime catalog/compat 测试、Host 历史重放 Wire；随后运行
  `pnpm --filter @topos/core typecheck`、`pnpm --filter @topos/core test` 和相关包 lint。

### P3：迁出 core 旧插件运行时与插件领域协议

依赖：P1、P2 完成；work/subagent/team/context/artifact/memory owning 包已有 compat entry。

- 删除 `topos-core/src/plugin/**`、`composition/kernel-plugin-contrib.ts`、
  `composition/kernel-plugins.ts` 及根入口 re-export；
- 将 `protocol/{work,subagent,member}.ts`、session/observability 领域 switch、插件路径字段迁入所有者；
- core 只保留通用 envelope、generic projection/presentation receipt 和 unknown escape hatch。
- Red/Green/Wire：逐插件历史行为对照 + core 空插件构建；冻结 bytes 对照必须是 byte-level fixture。
- 变异：把一个官方 event type、codec 或 projector 放回 core，P0 gate 必须精确变红。
- 验证：core 全量 test/typecheck/lint/build + owning 插件 compat tests + acceptance 历史 Wire。

### P4：Host/CLI 单轨切流并退役 capability/kernel 控制面

依赖：P1；所有剩余插件生产装配迁入 owning runtime。该批不能与 work/team/external-agent/memory/artifact
迁移代理并行修改 Host 热点。

- 删除 Host `kernel-plugins.ts`、`kernel-trust.ts`、`plugin-command-rpc.ts` 的旧路径与
  `control.ts` 的 `plugin.kernel.*`、`capability.*`；
- 删除 CLI `commands/runtime-plugins.ts` 旧 boot/trust；
- `run-wiring.ts`、workspace prompt、专家、命令、工具、后台、control 全部只读统一 registry；
- 用 unified plugin state 替代 capability state，迁移旧 disabled/trust 文档且保持曾停用状态。
- Red/Green/Wire：真实 Host/CLI 各跑 bundled+installed synthetic，批准/启用/运行/停用/撤权/重启；
  空 catalog 不回退。
- 变异：重新追加旧 fallback 或忽略空 catalog，acceptance 应出现重复贡献或官方工具泄漏。
- 验证：Host/CLI 全量 test/typecheck/lint/build + acceptance host/cli/empty-catalog。

### P5：收口发行物物理边界

依赖：P4 删除 Host/CLI/App 的具体插件依赖。

- package metadata 删除 manifest-bearing 直接依赖；sidecar 只 staging 平台依赖闭包；
- bundler externalize 全部 manifest 包；插件 runtime/UI/assets/d.ts/map 只位于精确 catalog root；
- CLI/macOS/Windows 三类产物执行摘要枚举和重复字节扫描。
- 变异：把一个插件依赖加回 Host、把 surface 打进 App assets、把插件 d.ts 放入 platform node_modules，
  构建期必须失败。
- 验证：desktop sidecar/portable tests，真实打包按 `desktop-packaging` 技能与 SDKROOT 绕法执行。

### P6：最终门禁、全仓变异与 smoke

依赖：P0-P5 及全部插件迁移完成。

- strict gate 切为 26 个 manifest 包全量零违规；删除迁移 baseline/feature flag/双写；
- 执行 9.2-9.7 的反向 manifest gate、installed 全能力夹具、local/remote host、CLI/desktop smoke；
- 最后再跑全仓 `typecheck`、`lint`、`test`、`build`、`check:no-placeholder`，并按独立评审处理 blocker。

## 共享热点与并行边界

### 禁止并行触碰的共享热点

以下文件/目录需要单一实现代理串行持有，否则极易产生两套状态机或互相覆盖：

- `packages/topos-plugin-contract/src/{types,manifest}.ts`；
- `packages/topos-plugin-node-api/src/index.ts`；
- `packages/topos-plugin-runtime/src/{activation,host-runtime,candidate-pipeline,contribution-registry,
bundled-catalog,workspace-catalog,migration-coordinator}.ts`；
- `packages/topos-core/src/protocol/**`、`src/session/**`、`src/plugin/**`、`src/index.ts`；
- `packages/topos-host/src/{main,control,host,run-wiring,kernel-plugins,kernel-trust,capability-rpc,
host-capabilities,plugin-catalog-rpc,plugin-call-rpc,plugin-background-services}.ts`；
- `packages/topos-cli/src/{cli.ts,commands/runtime-plugins.ts,commands/runtime-plugin-wiring.ts}`；
- `distribution/topos-plugin-bundles.json`；
- `packages/topos-desktop/scripts/{build-sidecar,prepare-bundle,stage-runtime-dependencies}.mjs`；
- `packages/topos-plugin-acceptance/test/package/platform-plugin-ownership.test.ts`；
- `migration-ledger.md` 与 `tasks.md`（只由总协调者在证据齐全后更新）。

### 可并行的包边界

在平台协议 shape 冻结后，下列 owning 包可各自独占并行迁移，前提是不改上面的共享热点：

- `{work}` 先行；完成 executor slot 后 `{subagent, team, workflow, context}` 可按插件目录分开，但它们对
  work slot 的契约变更必须串行；
- `{memory}`、`{artifact}`、`{mcp}`、`{desktop-pet}`、`{external-agent}` 可分别迁移自有 runtime/UI/compat；
- 8 个 provider 已基本关闭，只需在 P1 四层生命周期 API 稳定后各补同形 scope/drain 契约，包间可并行；
- App 插件 surface 迁移可按 owning 插件包并行，但 `PluginSurfaceHost`、bridge contract、全局路由与
  transcript generic renderer 仍是共享热点，必须由单一代理持有。

## 最高优先级三批

1. **P0 全量边界门禁**：没有它，继续迁移只能依赖手工列表，漏 import、影子 reducer、API 洗码和
   platform 重复字节都不会稳定暴露。
2. **P1 统一 installed 信任 + 四层 activation/epoch/drain**：这是删除 `toposKernel` 与 capability 双轨的
   最小运行时前提，也是 provider 回收、Host 通用控制面和真正禁用语义的共同底座。
3. **P2 legacy ownership + receipt publication gate**：这是把 frozen v1 领域代码从 core 迁出的硬前置；
   顺序倒置会改变历史模型上下文或让 installed 插件抢占旧事件所有权。
