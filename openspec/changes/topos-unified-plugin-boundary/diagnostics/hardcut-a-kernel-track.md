# 硬切 A：旧 `toposKernel` 轨删除诊断（A1 Host / A2 App / A3 Core）

> 基线：`feat/plugin-hardcut-decisions` @ `13681913`（叠在 PR #234 上），2026-10-07。只诊断，不改代码。
> 裁决依据：design §23（最高优先级）、tasks §10。`kernel-k7-k8-current-audit.md` 的调用链事实仍然成立，
> 但其中 N1/N2/N3、compat 发布、「v1 ledger 只剩一次迁移 reader」已被 §23 撤销，本文不再沿用。

## 0. 结论先行

1. **旧轨里藏着一块不是旧轨的东西：随仓预制专家包。** `host/src/kernel-plugins.ts#bootBuiltinExperts`
   （:482-500）把 `@topos/experts` 的 `builtinExpertPackages()` 塞进同一个 `state.full` 承诺，
   `kernelExpertPackagesOf` / `kernelPluginExpertsOf` 返回的是「预制 + 三方」的并集。整文件删掉，
   召唤目录、头像、团队、子代理专家清单、外部运行就全部变空。**A1 必须新建一个只装预制包的
   来源模块来接手**，这是 A1 唯一的「新代码」，也是最大的风险点。
2. **`materializeHostPluginGeneration` 应当删除，不 Wire。** 它只有自身测试与 `index.ts` 转出
   引用；`run-wiring.ts` 已经用 `capturePluginContributionGenerationSnapshot` 拿到每轮 snapshot，
   并把 `pluginGeneration.registry` 交给 `materializePluginRunContributions` / `materializeAgentContributions`
   （:271、:478、:507）。目录里**没有任何 bundled 插件贡献 `expert` 或 `prompt-command`**（全仓只有
   `plugin-skill` 贡献 `expert-package-projection`），所以 Wire 进去的 experts / promptCommands
   两半都是空投影。保留它等于再养一个零消费者的第二投影入口（审计 §2.4 已点名）。
3. **`<TOPOS_HOME>/plugins/` 的生产入口只有两处**：`topos-host/src/main.ts:455` 与
   `topos-cli/src/cli.ts:198` 的 `installedRoot: path.join(home, 'plugins')`。删掉这两行，
   `filesystem-host.ts:157-160` 自己就返回空 candidates。`plugin-runtime` 里的 installed
   staging / discovery / lifecycle / native policy 随之成为无生产调用者的代码，**不在 A1–A3 范围内**，
   需要另记一片（见 §6）。
4. 斜杠命令的新来源已经存在：`plugin-command-rpc.ts#catalogSourcesOf`（:87-102）只读目录
   `app-action` 贡献。A1 只需去掉 `sourcesOf(kernel…)` 并把方法改名为 `plugin.commands`。

## 1. A1：Host 删除旧轨

### 1.1 删除

| 文件                                                               | 说明                                                                    |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `packages/topos-host/src/kernel-plugins.ts`（731 行）              | 整文件。预制专家那一半迁到新模块（§1.2）                                |
| `packages/topos-host/src/kernel-trust.ts`（370 行）                | 整文件，含 `confirmKernelPlugin/list/approve/revoke/removeKernelPlugin` |
| `packages/topos-host/src/plugin-assets.ts`（225 行）               | 整文件，`/plugin-asset` 判定                                            |
| `packages/topos-host/src/plugin-generation-projection.ts`（36 行） | 见结论 2                                                                |

### 1.2 新增（接手者）

`packages/topos-host/src/host-expert-packages.ts`（名称可调，≤80 行）：

- `hostExpertPackagesOf(host): Promise<readonly LoadedExpertPackage[]>`：按 host `WeakMap` 记忆一次
  `builtinExpertPackages(EXPERT_PACKAGE_DEFAULTS)`；`rejected` 逐条经
  `host.onPluginNotice ?? stderr` 说 `BUILTIN_EXPERT_PACKAGE_INVALID`（照搬 `kernel-plugins.ts:494-499`）。
- `hostPackagedExpertsOf(host)`：返回同一次结果的 `expertSources`（供 `expertsWithPlugins`）。
- 测试要能注入非预制包（§3.2 的三份用例离不开它）：在 `HostOptions` 上加
  `expertPackages?: () => Promise<ExpertPackageCollection>`，缺省即上面那一行。这是组合根自己的
  装配参数，与 `pluginCatalog` 同类，不是新接缝。
- 可选：`team-source.ts:61` 自带一份 `builtinTeams` 缓存，可改读同一模块（不改也不影响正确性）。

`packages/topos-host/src/workspace-prompt-dirs.ts`（或并入 `catalog-plugin-prompts.ts`）：
`workspacePromptDirs(host) = [...hostPromptDirs(host.process.home), ...catalogPluginPromptsOf(host).dirs]`。
`openedPromptDirs` / `PLUGIN_PROMPT_DEFERRED` 那套账整个随旧轨消失（catalog 在宿主启动前已经物化完，
不存在「装配晚于工作区打开」）。

### 1.3 修改点

| file:line                                                                                          | 现状                                                                                         | 改成                                                                                         |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `run-wiring.ts:60-65`                                                                              | import 四个 `kernel*Of`                                                                      | 改 import `hostExpertPackagesOf/hostPackagedExpertsOf`                                       |
| `run-wiring.ts:243-251`                                                                            | `expertsWithPlugins(…, await kernelPluginExpertsOf())` + `kernelExpertPackagesOf()`          | 换成新模块两问                                                                               |
| `run-wiring.ts:409-430` `promptFlagsOf`                                                            | 三参，首参 `pluginFlags` 并做 `assertNoReservedPluginPromptFlags(catalogFlags, pluginFlags)` | 去掉 `pluginFlags` 参与那次 assert（保留与 `runFlags` 的合并；若 `runFlags` 也需防撞，另判） |
| `run-wiring.ts:518`                                                                                | `await kernelPluginPromptFlagsOf()`                                                          | 删除                                                                                         |
| `run-wiring.ts:536-545`                                                                            | `...(await kernelPluginToolsOf())` 与整段注释                                                | 删除，`toolExtensions: catalog.toolExtensions`                                               |
| `run-wiring.ts:559-565`                                                                            | `catalogPluginPromptsOf(…, pluginFlags)`                                                     | 去掉第 5 参（走缺省 `NO_RESERVED_PROMPT_FLAGS`）                                             |
| `plugin-run-preparation.ts:9,48,60`                                                                | 旧两问                                                                                       | 新模块两问                                                                                   |
| `summon.ts:68,528,548`                                                                             | `kernelExpertPackagesOf`                                                                     | `hostExpertPackagesOf`                                                                       |
| `summon.ts:73,386,409`                                                                             | `isManagedDirectory(layout.pluginsDir, pkg.root)` → `removable/providerId`                   | 删除：包来源的条目一律不可删                                                                 |
| `summon-rpc.ts:39,110-116`                                                                         | `source === 'package'` 分支调 `removeKernelPlugin`                                           | 删除分支；`removable !== true` 那道闸已覆盖                                                  |
| `summon-avatar.ts:38,67` / `summon-external-runtime.ts:57,183` / `plugin-platform-context.ts:5,36` | `kernelExpertPackagesOf`                                                                     | `hostExpertPackagesOf`                                                                       |
| `workspace-creation.ts:4,19` / `host-workspace-context.ts:4,21`                                    | `workspacePromptDirs(host, id)`                                                              | 新函数（不再需要 `workspaceId`）                                                             |
| `plugin-command-rpc.ts:54,66-84,121,147`                                                           | `kernelPluginCommandsOf` + `sourcesOf`                                                       | 删除；`sources: catalogSourcesOf(...)`；文件头与 :105-118 关于「第二轮批准」的注释删掉       |
| `control.ts:42-48`                                                                                 | import 四个 kernel-trust 函数                                                                | 删除                                                                                         |
| `control.ts:303-340`                                                                               | 五条 `plugin.kernel.*` 与注释                                                                | 删除；在 :88 `plugin.list` 旁新增 `'plugin.commands': (host) => listPluginCommands(host)`    |
| `http-face.ts:9-10,22,90-94,98-132`                                                                | `/plugin-asset` 路由与 `servePluginAsset`                                                    | 删除；文件头路由清单同步                                                                     |
| `main.ts:50,255-271,289-290`                                                                       | `confirmKernelPlugin` 注入 `pluginTrust` 与长注释                                            | 删除                                                                                         |
| `main.ts:455`                                                                                      | `installedRoot: path.join(target.home, 'plugins')`                                           | 删除（§23.2）                                                                                |
| `host-options.ts:5,54-68`                                                                          | `PluginTrustPrompt` 与 `pluginTrust` 字段                                                    | 删除；新增 `expertPackages?`                                                                 |
| `host.ts:162-163,203`                                                                              | `pluginTrust` 字段                                                                           | 删除（`onPluginNotice` 保留，`plugin-background-services.ts:278` 在用）                      |
| `index.ts:6-9`                                                                                     | 转出 `materializeHostPluginGeneration`                                                       | 删除                                                                                         |
| `topos-cli/src/cli.ts:198`                                                                         | `installedRoot`                                                                              | 删除（§23.2 的另一个生产入口，单行，随 A1 走）                                               |

纯注释残留（不改不影响构建，建议同片顺手改）：`capability-rpc.ts:4`、`capability-state.ts:11`、
`daemon-endpoint.ts:14`、`bootstrap-credential.ts:11`、`listen.ts:105`、`summon-avatar.ts:149`。

### 1.4 仍有消费者的导出：谁接手

| 被删导出                                                   | 消费者                                                                                                        | 接手                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `kernelExpertPackagesOf`                                   | run-wiring、plugin-run-preparation、summon×2、summon-avatar、summon-external-runtime、plugin-platform-context | `hostExpertPackagesOf`（仅预制，或 `HostOptions.expertPackages`）                                                    |
| `kernelPluginExpertsOf`                                    | run-wiring、plugin-run-preparation                                                                            | `hostPackagedExpertsOf`                                                                                              |
| `kernelPluginToolsOf` / `kernelPluginPromptFlagsOf`        | run-wiring                                                                                                    | 无（目录工具与 flags 已在 `catalog.*` / `catalogPluginPromptsOf`）                                                   |
| `workspacePromptDirs`                                      | workspace-creation、host-workspace-context                                                                    | 新 `workspacePromptDirs(host)`                                                                                       |
| `kernelPluginCommandsOf`                                   | plugin-command-rpc                                                                                            | 无（只剩 `catalogSourcesOf`）                                                                                        |
| `removeKernelPlugin`                                       | control、summon-rpc                                                                                           | 无（分支删除）                                                                                                       |
| `confirmKernelPlugin`                                      | main                                                                                                          | 无                                                                                                                   |
| `fabricatedProjectionSink` / `FABRICATED_DIGEST_MAX`       | 仅 `test/kernel-plugin-wire.test.ts`                                                                          | 无。注意：`plugin-runtime/src/activation.ts:180-183` 的守卫降级是**无声**的，旧轨那条告警没有新轨对应物（§6 未知 3） |
| `readPluginAsset/parsePluginAssetPath/PLUGIN_ASSET_PREFIX` | http-face                                                                                                     | 无（`/plugin-surface/` 在 `listen.ts:311` 独立）                                                                     |
| `materializeHostPluginGeneration`                          | 无生产消费者                                                                                                  | 删除                                                                                                                 |

## 2. A2：App 删除旧管理面与同 realm loader

### 2.1 删除

- `src/features/capabilities/model/kernel-plugin.ts`、`model/kernel-plugin-types.ts`
- `src/features/capabilities/data/kernel-plugin-commands.ts`、`data/plugin-surface.ts`（整文件，含
  `PLUGIN_ASSET_SCHEME/pluginAssetUrl/loadPluginSurfaces`，无其它消费者）
- `src/features/capabilities/ui/KernelPluginPane.tsx`、`ui/KernelPluginRemove.tsx`、`ui/kernel-plugin-pane.module.css`

### 2.2 修改点

| file:line                                                                                                                                                              | 改成                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `features/capabilities/data/index.ts:6-13`                                                                                                                             | 删 kernel 四函数与 `loadPluginSurfaces` 转出                                                                                                                                                                                                                     |
| `features/capabilities/model/index.ts:1-8`                                                                                                                             | 删 `KernelPlugin*` 转出                                                                                                                                                                                                                                          |
| `features/capabilities/index.ts:2`                                                                                                                                     | 删 `KernelPluginPane`                                                                                                                                                                                                                                            |
| `features/capabilities/data/plugin-slash-commands.ts:7-44`                                                                                                             | 方法名改 `plugin.commands`；文件头里「第二轮批准后重拉」整段改为「目录变更后重拉」                                                                                                                                                                               |
| `app/composition/host-commands.ts:5-12,20-52,81-114`                                                                                                                   | 删 `loadKernelPlugins`、`loadTrustedPluginSurfaces` 与 :114 调用；`hydrate` 去掉 `kernelPlugins`                                                                                                                                                                 |
| `app/composition/host-actions.ts:5-16,101-110,143-145,274-349`                                                                                                         | 删 approve/revoke/remove 三个 action 与实现；`refreshAfterRemoval`（:369-380）只拉 `loadWorkspaceAssets`                                                                                                                                                         |
| `app/composition/live-state.ts:34-37,151-157,233,301`                                                                                                                  | 删 `kernelPlugins` 字段/动作/初值；`pluginCommands` 保留                                                                                                                                                                                                         |
| `app/composition/app-flows.ts:411-419`                                                                                                                                 | 删三个 `on*KernelPlugin`                                                                                                                                                                                                                                         |
| `app/composition/AppPanes.tsx:5-11,36-58,66-69,85-115`                                                                                                                 | 删 `KernelPluginPane` 与相关 props；`commandRejections` 改交给 `PluginCatalogPane`（§2.4）                                                                                                                                                                       |
| `app/composition/WorkspaceRoutes.tsx:10,59,104`                                                                                                                        | 删 `kernelPlugins` 透传；:110 `commandRejections` 保留                                                                                                                                                                                                           |
| `app/composition/AppWorkspace.tsx:648`                                                                                                                                 | 删 `kernelPlugins={live.kernelPlugins}`；:627、:649 保留                                                                                                                                                                                                         |
| `app/composition/use-catalog-invalidation.ts`                                                                                                                          | **Wire**：目录变更时与 `loadWorkspaceAssets` 一起重拉 `loadPluginCommands`，dispatch `pluginCommands`；`setCapabilityEnabled` 成功后同样重拉（`catalogSourcesOf` 按 enabled owners 过滤，旧实现只在 kernel approve 后重拉，能力开关后命令表会过期）              |
| `platform/host/contracts/capability-listings.ts:7,12`、`ui/CapabilityPane.tsx:15,55`                                                                                   | 注释去掉 `KernelPlugin*`                                                                                                                                                                                                                                         |
| `features/launchpad/data/assets-parse.ts`、`platform/host/contracts/asset-listings.ts`                                                                                 | 可选：删 `providerId`（Host 不再发）                                                                                                                                                                                                                             |
| `topos-desktop/src-tauri/src/lib.rs:104,528,550-640,1625-1640,1950-1996`                                                                                               | 删 `topos-plugin` scheme、`plugin_asset_path/plugin_asset_response` 与单测；`tauri.conf.json:54-74` CSP 去掉 `topos-plugin:`/`http://topos-plugin.localhost`。若不想在 A2 冷编 Rust（本机须 `SDKROOT=…MacOSX26.5.sdk`），可推到 D1，但 A1 之后该 scheme 只会 404 |
| `tools/app-module-test-targets.mjs:54,57,61,62,65`、`tools/app-management-test-targets.mjs:204-223`、`tools/affected-tests.test.ts:669-681,862,935-943,1040,1068,2155` | 删已消失文件的路由与断言                                                                                                                                                                                                                                         |

`vitest.alias.ts:41-52` 与 `test/package/core-from-src.test.ts:27-36` 的注释以 `KERNEL_REGISTER_KEYS`
为存在理由；裸 `@topos/core` 别名还有 4 份用例在用，**别名保留、注释改写**。

### 2.3 测试

- 删除：`test/features/capabilities/ui/kernel-plugin-revoke.test.tsx`、`…/kernel-plugin-registers-parity.test.ts`、
  `test/integration/kernel-plugin-trust.test.tsx`、`test/features/capabilities/data/plugin-surface.test.ts`。
- 改写：`integration/plugin-slash-wire.test.tsx`（假宿主答 `plugin.commands`，:78-102、:135）；
  `integration/wire-host-actions.test.tsx:265-281`（删「删除插件问 plugin.kernel.remove」那条）；
  `integration/capability-wire.test.tsx:103,120,132`（去 `kernelPlugins` prop）；
  `integration/native-chrome-selectable-wire.test.ts:125`（计数表去掉 `KernelPluginPane.tsx`）；
  `features/capabilities/ui/capability-pane.test.tsx:293`（注释）。
- 新增（Red→Green→Wire）：
  1. `test/app/composition/host-commands.test.ts`（或现有 bootstrap 用例）：假 bridge 记录方法名，
     断言 bootstrap 调用集合**不含**任何 `plugin.kernel.` 前缀、且含 `plugin.commands`；Red 是当前实现。
  2. 目录失效重拉：派发 `catalog` 信封 → 断言 `plugin.commands` 被再调一次、composer `commands` 换成新表。
  3. 命令被拒挂到对应卡片：`PluginCatalogPane` 收到 `rejected[{pluginId:'p1'}]` → `data-catalog-plugin="p1"`
     卡内出现 `data-command-rejected`；pluginId 不在目录中的落到组尾（断言结构属性，不断言文案）。
  4. 源码门禁（AST/字符串扫描 `src/`）：不含 `plugin.kernel.`、`KernelPlugin`、`/plugin-asset`、`topos-plugin://`。
- 验证：`pnpm --filter @topos/app typecheck && pnpm --filter @topos/app test`，以及
  `node --test tools/affected-tests.test.ts`（以 `tools/package.json` 实际脚本为准）。

### 2.4 插件页形态（供 UX 初稿）

删掉旧 pane 后「插件」页签正文是单列栈，只剩两组：

1. **插件目录组**（`PluginCatalogPane`）：每个 bundled 插件一张卡（名称、状态、设置入口）。
   **新增**：该插件贡献但未生效的斜杠命令，作为卡内一段「未生效的命令」列表，每行 `/name` + 宿主写的
   三段式理由。缺省态（无被拒命令）不出现任何标记。`pluginId` 不在目录里的被拒命令（理论上只剩坏声明）
   落在组尾一张无主卡。
2. **能力块组**（`CapabilityPane`）：不变（它的退役归 D1）。

消失的东西：顶部「内核级插件」组头与 ShieldWarning 图标、批准/停用/删除三个按钮及确认、「需要重启」结果条、
坏包卡。没有任何「待批准」状态可画——§23.2 之后只有 bundled 一个来源。初稿须给出：有被拒命令 / 无被拒命令
两帧，亮暗各一，按 `control/rules/ux-design-workflow.md` 写入本 change 的 design 后再动 UI。

## 3. A3：Core 删除旧 parser/trust/loader/discovery/registrar

### 3.1 删除

- `src/plugin/manifest.ts`、`src/plugin/trust.ts`、`src/plugin/loader.ts`
- `src/node/kernel-plugins.ts`
- `src/composition/kernel-plugins.ts`
- `src/composition/kernel-plugin-contrib.ts`（`registerPluginModelVisibleEvent/registerPluginRunInterceptor/
pluginPromptDirectory/assertSectionIdPrefixed/promptDirectoriesMissedByOpenWorkspace/KernelPluginContribError`
  在 A1 之后全仓零生产调用者；新 runtime 直接用 `registerModelVisibleEvent`（`plugin-runtime/src/activation.ts:185`））
- 测试：`test/plugin/{kernel-manifest,loader,trust}.test.ts`、`test/node/kernel-plugins{,-smoke}.test.ts`、
  `test/node/fixtures/kernel-plugin-smoke/`、`test/composition/kernel-plugins.test.ts`、
  `test/composition/kernel-plugin-contrib.test.ts`（先把 `pluginPromptFlag` 的断言迁出）

### 3.2 修改 / 迁出

| file:line                                                                                      | 改成                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/plugin/types.ts`                                                                          | **不能删**：`commands.ts:19` 依赖 `PluginError/PluginId`，`browser-safe-entries.test.ts:163` 钉住这条边。删 `KernelPluginRegistrations/PromptSection/Interceptor/Manifest`；`PLUGIN_ERROR_CODES` 收缩为 `commands.ts` 实际抛的 `'manifest-invalid'`（其余五个只服务旧轨）                     |
| `src/plugin/index.ts`                                                                          | 只留 `PLUGIN_ERROR_CODES/PluginError/PluginErrorCode/PluginId`；文件头改写                                                                                                                                                                                                                    |
| `src/composition/kernel-plugin-contrib.ts:78` `pluginPromptFlag`                               | 迁到 `src/composition/plugin-prompt-flag.ts`（或 `prompt/section.ts` 挨着 `sanitizePluginId`）；Host `catalog-plugin-prompts.ts:1`、`plugin-subagent/src/runtime.ts:17` 照旧从 `@topos/core` 引                                                                                               |
| `src/composition/kernel-plugins.ts:185-195` `KernelPluginExpertContribution`                   | 迁到 `expert-packages.ts`，改名 `PackagedExpertContribution`（`{pluginId, source}`）；`plugin-experts.ts:46,60,72,113`、`expert-packages.ts:37,58` 改引                                                                                                                                       |
| `src/composition/index.ts:209-239,253-272,302`                                                 | 删 kernel 转出块、`promptDirectoriesMissedByOpenWorkspace` 一族、`RejectedKernelPlugin`；保留 `pluginPromptFlag`、`expertsWithPlugins`、`collectExpertPackages/expertDefinitionsOf`、`registerRunInterceptor`                                                                                 |
| `src/index.ts:462-476`                                                                         | `export * from './plugin/index.js'` 保留（已瘦身），删除关于 `createNodePluginTrustStore` 的注释块                                                                                                                                                                                            |
| `src/scope/home.ts:78,196,205,210`                                                             | `pluginsDir` / `plugin()` 在 A1 后零生产消费者，删除并改 `test/scope/home.test.ts:124-131,153`；若担心 CLI/doctor 展示数据根布局，先 `rg layout.plugin` 再定                                                                                                                                  |
| `src/prompt/watch.ts:74,129-148` `thirdParty`                                                  | 唯一写入点 `pluginPromptDirectory` 被删，判断分支变成无人触发。**保留**（纯提示词原语，不属旧轨），注释改写，标为 D1 决定                                                                                                                                                                     |
| `src/session/model-visible.ts:218,260` `guardModelVisibleProjector`                            | 唯一生产消费者被删。保留为原语；可选：让 `activation.ts:180-183` 改用它以消除重复守卫（属 C/D，别在 A3 做）                                                                                                                                                                                   |
| `src/composition/expert-packages.ts:20`、`prompt/section.ts:149,412`、`prompt/watch.ts:71,134` | 注释里的旧符号名改写                                                                                                                                                                                                                                                                          |
| `test/package/out-of-scope.test.ts:120-160`、`test/loop/scope.test.ts:180-245`                 | 名单删掉 `bootKernelPlugins/createKernelPluginRegistry/loadKernelPlugins/parseKernelPluginManifest/pluginTrustLedgerPath/pluginTrustVerdict/surveyKernelPlugins/revokeKernelPluginTrust/PLUGIN_KERNEL_MANIFEST_FIELD/PLUGIN_NOTICE_CODES/PLUGIN_TRUST_LEDGER_*`（名单本来就「只许缩不许长」） |
| `test/composition/plugin-experts.test.ts`                                                      | 改引新类型名                                                                                                                                                                                                                                                                                  |
| `tools/affected-tests.test.ts:374`                                                             | 删 `kernel-plugin-smoke` 路由断言                                                                                                                                                                                                                                                             |

保留出口核对：`@topos/core/plugin-commands`（`package.json:29-32`）、`@topos/core/plugin-control`
（`control.ts`，零依赖）、`pluginPromptFlag`、`registerModelVisibleEvent`（`@topos/core/extension`）、
`registerRunInterceptor`、`PLUGIN_ORDER_RANGE`（`prompt/section.ts:134`）。

### 3.3 测试

- 新增 `test/composition/plugin-prompt-flag.test.ts`：把 `kernel-plugin-contrib.test.ts` 中命名法与
  「连字符/下划线归一」两条断言原样搬入（Green 即可，属迁移不属新行为）。
- 新增门禁 `test/package/kernel-track-removed.test.ts`：(a) `src/**` 文本不含 `toposKernel`、
  `KernelPlugin`、`plugin-trust.json`、`bootKernelPlugins`；(b) 根入口 `Object.keys(await import('@/index'))`
  不含上述名单；(c) `dist` 构建后 `.d.ts` 同样不含（若包内已有 dist 扫描模式就复用）。
  变异：把 `trust.ts` 恢复 → (a) 红；在 `composition/index.ts` 加回一行转出 → (b) 红。
- CLI 两份既有门禁 `topos-cli/test/commands/kernel-plugin-sentinel.test.ts`、
  `test/package/kernel-plugin-removal.test.ts` 继续有效（断言的是「不 import」），不删；sentinel 在
  A1 删 `installedRoot` 后仍应绿（且更强：连 discovery 都不走）。
- 验证：`pnpm --filter @topos/core typecheck && pnpm --filter @topos/core test && pnpm --filter @topos/core build`，
  随后 `pnpm --filter @topos/host --filter @topos/cli --filter @topos/app --filter @topos/experts --filter @topos/plugin-subagent typecheck`
  （A3 删的是公开导出，下游 typecheck 就是删包构建证据，§23.4）。

## 4. A1 测试细则

### 4.1 删除

`test/kernel-plugin-wire.test.ts`、`test/kernel-revoke.test.ts`、`test/kernel-trust-desk.test.ts`、
`test/plugin-asset-e2e.test.ts`、`test/plugin-assets.test.ts`、`test/plugin-fixture.ts`、
`test/plugin-generation-projection.test.ts`、`test/package/kernel-prompt-query-ownership.test.ts`（它守的文件已不存在）。

### 4.2 改写

- `test/plugin-command-rpc.test.ts`：保留 :159-198（目录动作）与 :229-322 中可改用目录 `app-action`
  夹具的撞名/保留名用例；删 :199-227、:324-363 这些依赖「点头 / 第二轮批准」的用例；方法名改 `plugin.commands`。
- `test/plugin-prompt-dirs.test.ts`：保留 :173-191「catalog 目录进入工作区装配」；删 :125-171、:193-229
  （内核标志保留权已无来源）、:231-323（deferral 机制消失）。
- `test/plugin-prompt-flag.test.ts`：:61-70 命名法迁到 Core（§3.3）；:155-末尾删除。
- `test/single-executor.test.ts:231-280`（插件授信两段）删除，其余保留；去掉 :35 import。
- `test/support.ts:133,168`：删 `pluginTrust` 选项，加 `expertPackages` 透传。
- `test/summon-avatar.test.ts`、`test/summon-display.test.ts`：不再往 `<home>/plugins/` 放 `toposKernel` 包，
  改为临时目录 + `collectExpertPackages({packages:[{id,root}], defaults})` 经 `HostOptions.expertPackages` 注入；
  `summon-display.test.ts:111-145` 两条「第三方可删除 / remove 卸载提供方」改为断言**包来源条目不带
  `removable/providerId`** 且 `summon.remove` 回 `SUMMON_NOT_REMOVABLE`。
- `topos-plugin-acceptance/test/host/expert-package-wire.test.ts:94,183`：同上换注入；
  `wiki-wire.test.ts:136`：方法名改 `plugin.commands`。

### 4.3 新增（Red→Green→Wire）

1. **预制专家仍可召唤**（Wire 证明）：真实 `ToposHost`（不注入）调 `summon.list` → 至少含一个
   `@topos/experts` 预制包 id；`run-wiring` 一轮后 `subagent_experts` 工具结果含其成员。Red 方式：先把
   新模块返回空表，用例必须红。
2. **`<home>/plugins/` 零参与**：在临时 home 的 `plugins/` 下放一个合法 `toposPlugin` 包（带入口副作用
   写 marker），`startDaemon` 起来后 `plugin.list` 不含它、marker 不存在、`plugins.objects` 目录未被创建。
   变异：恢复 `main.ts:455` → 红（`plugins.objects` 被 staging 创建）。CLI 同形一条放
   `topos-cli/test/commands/`，变异 `cli.ts:198`。
3. **旧方法与旧路由已不存在**：`dispatchControl` 调 `plugin.kernel.list|approve|revoke|remove|commands`
   各回 method-not-found；HTTP `GET /plugin-asset/x/y` 回 404。
4. **源码门禁** `test/package/kernel-track-removed.test.ts`：`src/**` 不含 `kernelPlugin`、`kernel-trust`、
   `plugin-asset`、`pluginTrust`、`plugin.kernel.`、`installedRoot`。

验证：`pnpm --filter @topos/host typecheck && pnpm --filter @topos/host test`；
`pnpm --filter @topos/plugin-acceptance test -- host/expert-package-wire host/wiki-wire`；
`pnpm --filter @topos/cli test -- kernel-plugin plugins`（CLI 只动一行，跑相关文件即可）。

## 5. 与并行切片的文件冲突

| 文件                                                                      | A 片                                                       | 冲突方                                                                                                     | 说明                                              |
| ------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `topos-host/src/main.ts:447-463`                                          | A1 删 :455                                                 | **B1** 删 `legacyOwnership`（:456-463）与 `ownershipContext`                                               | 同一个对象字面量，必冲突；建议 A1 先合，B1 rebase |
| `topos-cli/src/cli.ts:195-215`                                            | A1 删 :198                                                 | **B1** 删 `runLegacyCompatibility`（:211 起）                                                              | 相邻行                                            |
| `topos-core/src/index.ts`、`composition/index.ts`                         | A3                                                         | **B1** 删 v1 codec / materialization 导出                                                                  | 同文件不同块，易手工合                            |
| `topos-core/test/package/out-of-scope.test.ts`、`test/loop/scope.test.ts` | A3                                                         | B1                                                                                                         | 同一张名单                                        |
| `topos-host/src/run-wiring.ts`                                            | A1                                                         | **C6** Team（`teamRuntimeOf`/`TEAM_*`）、**C8** External Agent（`withExternalAgent`）、C2/C1（extensions） | A1 只动 :60-65、:243-251、:409-430、:518-565      |
| `topos-host/src/summon.ts`、`summon-rpc.ts`、`team-source.ts`             | A1                                                         | **C6** Team                                                                                                | 召唤目录与团队同文件                              |
| `topos-host/src/summon-external-runtime.ts`                               | A1（单行）                                                 | **C8**                                                                                                     | 低                                                |
| `topos-plugin-subagent/src/runtime.ts:17`                                 | A3（若 `pluginPromptFlag` 换路径但仍从根入口转出则零改动） | **C5**                                                                                                     | 保持根入口转出即可避开                            |
| `topos-app/src/app/composition/AppPanes.tsx`、`CapabilityPane.tsx`        | A2                                                         | **D1**（CapabilityPane 退役）                                                                              | D1 在最后，A2 只删旧 pane                         |
| `topos-desktop/src-tauri/src/lib.rs`、`tauri.conf.json`                   | A2（或推 D1）                                              | **C9** Desktop Pet（原生窗口改通用能力）、D1（Tauri 插件 command）                                         | 同一个 `Builder` 链，强烈建议只让一片动 lib.rs    |
| `tools/affected-tests.test.ts`、`tools/app-*-test-targets.mjs`            | A2、A3                                                     | 所有删文件的 C 片                                                                                          | 每片都会改，按合并顺序 rebase                     |

## 6. 风险与未知

1. **预制专家包回归**（高）。`kernelExpertPackagesOf` 有 7 个生产消费者，换源后若漏一个，召唤目录或子代理
   专家清单会静默变空。§4.3-1 必须用真实 host、不注入。
2. **`HostOptions.expertPackages` 是否被视为新接缝**（中）。它不是 `defineService` 键，只是组合根参数；
   若评审不接受，替代是让 avatar/display 用例直接对 `readSummonAvatar` 传 `LoadedExpertPackage`，但
   `summon.list` 的 RPC 层就测不到了。
3. **伪造投影告警丢失**（低–中）。旧轨 `fabricatedProjectionSink` 是全仓唯一把守卫降级说出来的出口；
   新轨 `activation.ts` 静默降级。这不是 A 片引入的退化（bundled 插件今天就是静默的），但 A1 删掉后
   「有告警」的路径一个都不剩，建议在 tasks 已知口子里记一行。
4. **plugin-runtime installed 管线成为死代码**（中，工作量未入预算）。`installed-staging.ts`、
   `installed-discovery.ts`、`runtime-installed-discovery.ts`、`installed-lifecycle.ts`、
   `native-capability-policy.ts` 的 installed 分支、`filesystem-host.ts:157-193`、
   `host-runtime.ts#startPluginRuntimeHostWithInstalledDiscovery`、以及
   `host-process-policy-wire.test.ts:143,304`、`plugin-acceptance/test/catalog/protocol-negotiation.test.ts:62-124`
   的 installed 用例。§23.2 说「不在本 change 预留半成品」，严格读应当删；但它不在 A1–A3 任何一片的
   文件清单里。建议新增 **A4（plugin-runtime installed 来源删除，0.5–1 亿）**，或明确并入 D1。
5. **`PromptDirectory.thirdParty` 与节 id 前缀闸**（低）。删掉唯一写入点后，目录插件的提示词不受
   `assertSectionIdAllowed` 前缀约束——这是**现状**（`catalog-plugin-prompts.ts:26` 本来就没打标记），
   不是 A3 引入，但 A3 之后这条闸完全无人触发，D1 要决定删闸还是给 catalog 目录打标记。
6. **A1 合并后、A2 合并前 App 的形态**：`loadKernelPlugins`/`loadPluginCommands` 都吞错给空表，App 不会
   白屏，但斜杠命令全部消失（App 还在问 `plugin.kernel.commands`）。A1 与 A2 应同一天合并，或 A1 临时同时
   保留 `plugin.kernel.commands` 作别名、由 A2 删除（不推荐：多一次往返的半成品）。
7. **能力开关后命令表过期**是既有缺陷（旧实现只在 kernel approve 后重拉），A2 顺手 Wire；若评审要求严格
   外科手术，可拆出去，但 composer 会在关掉 Wiki 后仍显示 Wiki 命令直到重启。
8. 未核实：`topos-doctor` 是否展示 `layout.pluginsDir`（`rg` 生产代码未命中，但 doctor 的 node 入口按字符串
   拼路径的可能性未逐行读）；A3 删 `pluginsDir` 前再扫一次 `'plugins'` 字面量。

### token 预估修正

- **A1：3–6 亿 → 2.5–4.5 亿。** 删除量大（~1360 行 src + ~2000 行测试），但新代码只有两个小模块；
  最贵的是 §4.2 的三份召唤/专家包用例换注入方式。若把风险 4 并入 A1，回到 3.5–5.5 亿。
- **A2：1.5–3 亿 → 维持 2–3 亿。** 删除机械，但多了 UX 初稿（两帧×亮暗）、被拒命令迁到目录卡、目录
  失效重拉的 Wire；若 Tauri scheme 也在 A2 删，加 0.3 亿与一次 Rust 冷编（SDKROOT 绕法）。
- **A3：1.5–3 亿 → 1–1.8 亿。** 删除为主，真正要想的只有 `types.ts` 瘦身、两个类型迁出与名单测试；
  下游 typecheck 即证据。
- **新增 A4（installed 管线删除）0.5–1 亿**，或并入 D1。
