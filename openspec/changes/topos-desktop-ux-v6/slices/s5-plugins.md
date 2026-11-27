# S5 第二阶段 A 实施回执

2026-11-26。仅实现不依赖 S1a 的能力层；没有修改 App 界面、主题、锁文件或依赖，没有提交/推送。

## 已实现

- 采纳指挥裁决：完整预构建目录包；安装作用于当前数据目录的全部工作区；仅新增安装，不覆盖已有身份/版本，不提供卸载或升级。外部索引、更新和发布保持未连接。
- 只读检查不执行模块：manifest、整包摘要、协议主版本、本地资格、能力身份及必需/可选依赖；生产依赖递归检查包内闭包、版本及 os/cpu 声明，不借开发机祖先目录的依赖，不安装依赖或执行脚本。
- 有界复制：最多 50,000 个目录条目、64 层、总文件字节 1 GiB、单文件 256 MiB；流式复制，拒绝链接、特殊文件及跨平台非法/大小写归一冲突名。保留执行位，文件与目录同步后同卷 rename 发布。
- 候选冻结、用户/令牌/generation 校验、目录版本及摘要重验；确认幂等，跨实例竞争只允许一次发布。取消到达重验阶段时可阻止发布，进入 prepared 后返回实际阶段，不谎报已取消。
- 安装阶段日志、prepared/committed 区分、未提交目录撤回、外部改变不删除；已提交响应丢失时重试读取持久事实。回执直接投影已提交事务，避免维护第二份安装事实。
- 宿主和 CLI 经 `installationDocs` 在 `beforeDiscovery` 恢复；恢复与发现/提交使用现有 `DocStore.runExclusive`，没有另造跨进程锁。损坏或无法恢复时暂停本地发现并保留材料，发行目录仍可加载；CLI 输出本地恢复原因。CLI 的启用仍遵守既有清单/环境变量策略，不重写通用启停算法。
- 来源草稿仅当前用户：HTTPS 本地归一、等价来源去重、拒绝凭据/查询/片段、未连接态、版本比较与原子保存、重读/删除。零来源出网，不读取密钥。
- 发布草稿保存/读取/修改/删除；无候选为未检查，关联真实候选并校验名称/版本/摘要后才是 valid。候选失效或字节改变时读取投影降为未检查；始终没有发布成功终态。
- 已装配插件详情投影保留完整依赖声明和实际贡献摘要；不暴露包路径或执行入口，不将声明冒充授权。新增方法已接真实 `dispatchControl`，没有等待界面才能使用的孤立 handler。

## 公共接口与接线

### 插件基础设施公开导出

导入路径均为 `@topos/plugin-runtime`，实现位于 `packages/topos-plugin-runtime/src/`：

```ts
inspectLocalPlugin(
  root: string,
  reserved: readonly ToposPluginManifest[],
  signal?: AbortSignal,
): Promise<LocalPluginInspection>

createPluginInstallationService(options: PluginInstallationOptions)
// options = { root: string, docs: DocStore,
//             reserved: () => readonly ToposPluginManifest[] }
// 返回对象的方法：
inspect(userId: string, source: string, signal?: AbortSignal): Promise<PluginInstallationPreview>
confirm(userId: string, preview: Pick<PluginInstallationPreview,
  'candidateId' | 'generation' | 'confirmationToken'>): Promise<PluginInstallationReceipt>
cancel(userId: string, operationId: string): Promise<PluginInstallationReceipt>
list(userId: string): Promise<PluginInstallationReceipt[]>
inspectionForDraft(userId: string, candidateId: string): Promise<{
  name: string; version: string; digest: string; checkedAt: number;
}>

withPluginInstallationLock<T>(docs: DocStore, task: () => Promise<T>): Promise<T>
recoverPluginInstallations(root: string, docs: DocStore): Promise<void>
```

同时导出 `LocalPluginInspection`、`PluginInstallationOptions`、`PluginInstallationPreview`、`PluginInstallationReceipt` 和带稳定 `code` 的 `PluginInstallationError`。恢复函数要求调用方持安装租约，普通消费者应使用下面已接线的文件系统组合入口，避免嵌套租约。

既有 `startFilesystemPluginRuntimeHost(options)` 的公开 options 增加 `installationDocs?: DocStore`；组合根同时传 `localRoot` 与 `installationDocs` 时自动执行安装租约和发现前恢复。宿主 `daemon-plugins.ts` 与 CLI `cli.ts` 已接；原有迁移/激活钩子继续执行，临时 ProcessContext 在启动完成后释放。S8 维护租约仍归 S8，本次仅复用 core 文档租约实现安装互斥，没有实现 S8 的维护能力。

预览含插件身份、真实版本/digest、data-home 范围、local 来源、默认启用意图、重启生效事实、依赖与贡献摘要；不含执行路径。回执含 operationId、插件身份、phase、版本/digest、local 来源及实际安装时间（若已安装）。UI 必须以 phase 区分未提交、取消、回退及 committed，不能从安装回执推断运行状态。

### 宿主内部导入点与 RPC

- `packages/topos-host/src/plugin-install-rpc.ts`：`pluginManagementMethods`（只读方法名→handler 表），`pluginInstallationServiceOf(host: ToposHost)`（按 host 持有安装服务）。`control.ts` 已加一处方法表展开并透传检查 AbortSignal，S1 汇聚时保留此接线。
- `packages/topos-host/src/plugin-detail-rpc.ts`：`pluginDetailsOf(host: ToposHost, pluginId: string)`，返回通用详情投影。
- `packages/topos-host/src/plugin-management-drafts.ts`：`previewPluginSource(locator: string)`、`readPluginDrafts(docs, userId, kind)`、`mutatePluginDrafts(docs, userId, kind, params, remove?, inspection?)`；kind 为 sources 或 publish-drafts。inspection 参数由服务端真实候选检查提供，不接受客户端声称 valid。

| 已注册 RPC                                | 参数要点 / 结果                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `plugin.details`                          | `{pluginId}` → 已装配详情；授权无法投影则 unavailable，更新源 not-connected                               |
| `plugin.installations.list`               | 当前用户发起的安装记录；其他已装配项继续读 `plugin.list`                                                  |
| `plugin.install.inspect`                  | `{source}` 绝对目录路径 → 真实冻结候选预览；响应前检查支持 AbortSignal                                    |
| `plugin.install.confirm`                  | `{candidateId,generation,confirmationToken}` → 实际事务回执；目标由宿主决定                               |
| `plugin.install.status`                   | `{operationId}` → 当前用户该事务的实际阶段                                                                |
| `plugin.install.cancel`                   | `{operationId}` → 取消结果或已跨临界点的实际阶段                                                          |
| `plugin.sources.preview/list/save/remove` | preview 用 locator；save 用 locator、可选 id/displayName、expectedRevision；remove 用 id/expectedRevision |
| `plugin.publish-drafts.list/save/remove`  | save 用 name/version/summary、可选 id/candidateId、expectedRevision；remove 用 id/expectedRevision        |

RPC userId 来自 host，不由请求参数决定。expectedRevision/generation 须为数值，发布版本是 semver 字符串；客户端不得传入伪造的 validation。保存文档限定 128 项，当前 host 内候选限定 128 个，超限拒绝继续检查/新增，不静默丢弃旧数据。

## 存储及与 spec 的具体化

- 安装账本：DocStore `plugin-management/transactions/<operationId>.json`，schemaVersion 1，记录创建/确认/安装时间、用户、local 来源、摘要、目录版本及阶段。没有上一代此 schema 需要迁移；未知版本/损坏保留原文件并拒绝继续。原有手工本地目录不搬迁、不接管、不删除。
- 安装目录：既有 `<home>/plugins/<pluginKeyOf(id)>`；本次 staging / 回退目录为同根隐藏目录，只有日志明确归属的 staging 才清理。回退材料留在隐藏隔离目录，不当作缓存删除。
- 当前用户草稿：公开 `userDataDocKey(userId, 'plugin-management', 'sources.json' | 'publish-drafts.json')`，schemaVersion 1 的 `{revision,items}` 文档，修改用同文档 `runExclusive`；未使用 spec 举例的逐草稿文件，改为每类一个有界文档，便于同一 CAS 原子维护列表及去重。
- 回执不另写 receipts 文件，而从 committed 日志投影；这避免“包已提交但第二份回执写失败”产生双真相，状态查询可在响应丢失后找回。
- 本次新增 `plugin.details`，不改变 `plugin.list` 原有行形状，避免既有消费者被迫同步修改；详情返回版本化管理面所需的完整依赖字段。

## 验证结果

最终相关测试共 **36 条通过**，未跑全仓或包全量测试：

```sh
pnpm --filter @topos/plugin-runtime exec vitest run test/local-plugin-inspection.test.ts test/local-plugin-loader.test.ts test/plugin-installation.test.ts
# 3 文件、21 条通过
pnpm --filter @topos/host exec vitest run test/plugin-install-rpc.test.ts test/plugin-management-drafts.test.ts
# 2 文件、7 条通过
pnpm --filter @topos/cli exec vitest run test/plugin-install-recovery.test.ts test/plugin-runtime-wire.test.ts
# 2 文件、8 条通过
```

`@topos/plugin-runtime`、`@topos/host`、`@topos/cli` 各自 `pnpm --filter <包名> typecheck` 和 `lint` 均退出 0。依赖构建缺席时先运行 `pnpm --filter @topos/core... build`、`pnpm --filter '@topos/host^...' build`、`pnpm --filter '@topos/cli^...' build`，新增导出后再次 `pnpm --filter @topos/plugin-runtime build`，均退出 0；没有新增依赖或改 lockfile。

Red 证据：最初纯检查模块缺席，安装服务缺席；草稿公开入口返回 UNKNOWN_METHOD；依赖闭包/目标系统拒收两条用例在补实现前失败；新增详情方法在注册前失败。Green 均由上述最终相关测试验证。没有对文案/颜色作验收断言；文件字节和路径保密断言针对实际数据行为。

变异检验（最终实现版本）：将提交前 `current.digest !== candidate.record.digest` 改成不生效的比较，再跑 `test/plugin-installation.test.ts`，**11 条中 1 条失败、10 条通过**；失败为篡改副本仍被安装。逐字节恢复后 **11 条全部通过**。变异前后该源文件 SHA-256 同为 `fbb83bd2972afc57659a3e68e415b33c92b8264fe6b0ae59f949555b2f7cd602`。没有保留变异代码。

Sumi：已按当前 Codex session 完成 boundary confirm、task/context；首次默认命令误绑定环境中的另一个宿主会话，显式指定当前 CODEX_SESSION_ID 后门禁正常，未改/绕过钩子。最终 delta `run check` 返回 PASS（`check#r20261126155005071-fbf8c9`），不是全量集成或真机结论。`git diff --check` 无空白错误。

## 留到界面阶段与剩余验证

- 场景 31、32、33、34、35、36、93、113、116、117、118、129、130、131、132、133 的实际 UI、亮暗/窄窗、键盘、返回、焦点、壁纸/材质均未实施/验收；本阶段只交付其后端入口，不能宣称这些场景整体完成。
- S1a 到位后消费集合/设置/浮层/token；S1 的 control 注册已有最小接线，其他壳文件未动。S7 拥有统一重启忙碌查询，本片只返回 restart-required，未实现第二套忙碌判据或主动重启。
- Windows/macOS 真机目录选择、原生模块 ABI、文件占用、目录同步支持、实际进程崩溃/断电及原生材质未测。恢复用例使用真实文件和阶段/写失败注入，不把它当作已做 SIGKILL 或断电实验。
- 沙箱不能监听环回端口，既有会话 `withHost` 夹具的端口预探测会失败；新增纯管理夹具仍创建真实 ToposHost 并走真实 dispatchControl，但不启动监听，不改既有会话夹具。没有因此宣称全部既有宿主用例通过。
- 本地目录包的依赖范围仅支持当前 semver 检查器接受的版本约束；不解析仓库/URL/安装脚本。静态检查不保证动态 import 或原生 ABI 一定可用，实际加载失败仍由运行目录报告。
- S8 不应回收安装账本、在途 staging 或回退材料；这些不属于其会话历史清理白名单。没有待指挥追加产品裁决；全量 BDD/集成、系统层崩溃与界面验收交指挥汇聚阶段安排。

## 第二阶段 B：界面与真实入口（2026-11-26）

本节承接上面的能力层，不改安装范围、包格式、来源或草稿存储协议。已实现 16 个场景的界面路径；**尚未取得运行截图与原生验收证据，不将代码接线等同于亮暗、窄窗真机验收通过。**

### 场景与接线

| 场景          | 实现与实际行为                                                                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 31、32        | `PluginCollectionPage` + `InstalledPluginCard`，真实 `plugin.list` 去重目录、启停政策、异常原因和被拒命令。两列行式集合，800px 以下一列。未装配的已提交安装单独显示账本状态，不冒充运行中。                                |
| 33、129       | 市场页保留搜索、来源筛选和名称顺序；外部与社区目录均显示未连接。可管理本机来源草稿、检查本地目录；没有推荐、认证、样本数量或虚假网络重试。                                                                                 |
| 34            | `PluginDetailPage` 调用 `plugin.details`；显示实际版本、来源、依赖、声明和摘要，介绍/更新/权限分栏。更新未连接、授权详情不可用各自说明，不将清单当授权。                                                                   |
| 35、93        | `PluginInstallDialog` 从实际检查预览确认；数据目录的全部工作区共用，重新打开应用后生效。内容滚动与固定操作复用 S1a `EditorDialog`，浮层沿用稳定实底，不自带壁纸。                                                          |
| 36            | 既有 `PluginConfigPage` 通过 `PluginSettingsShell` 的 `defineSettingsPages` 注册平台承载页，复用 S1a `SettingsShell`、`SettingsGroup`。模型槽与插件 settings surface 仍走原公开宿主，隐藏时暂停活动；返回保持原集合/详情。 |
| 113           | 原生优先、浏览器目录浏览器降级均复用 `useFolderPickerWithError`；选择完整目录→真实 inspect→确认。不接受压缩包，不执行安装脚本。                                                                                            |
| 116、117、118 | S1a `CollectionShell` 驱动真实 loading/error/empty/no-results；失败可重新读取，来源筛选保持可见。查询和来源筛选区分；旧连接晚到应答不得覆盖新连接，草稿回读失败不覆盖输入。                                                |
| 130           | S1a `AnchoredMenu` 提供浏览目录、来源链接、本地目录三个真实入口。资源类型分段的其他入口从清单贡献标题和路由生成，不在平台写具体插件身份。                                                                                  |
| 131、133      | `PluginSourceDialog` 调用本地 preview，展示地址和服务未连接，再按 revision 保存来源草稿。地址变更使旧预览失效；版本冲突回读后保留输入，可重试。                                                                            |
| 132           | `PluginPublishDraftDialog` 提供空名称/版本/说明、本地检查和本机保存；名称与版本匹配真实候选才传 candidateId，由服务端复验。草稿支持重开、编辑和确认删除；真实发布不可用。                                                  |

与图稿的明确偏离沿用 spec §2：删除无真实来源的数据，安装范围改为当前数据目录；只支持完整预构建目录；市场不生成推荐区。新增「发布草稿」页签承接保存后的重开/编辑/删除，避免把本机保存误当发布。插件设置使用 S1a 注册壳；平台只注册通用承载页，不改清单贡献协议，不将插件设置实现复制到平台。

参考核对继续使用第一阶段已逐一查看的 16 场景亮暗图及原型源码；本轮另复核 31/33/34/35/131 的亮暗代表图、33 与 35 的窄窗图。没有产品渲染截图，不能声称逐像素还原已验收。安装失败、取消与恢复采用既有失败/等待原语及真实阶段提示，没有新增独立视觉世界；这些状态的设备截图仍需汇聚时归档。

### 导入点、签名与最小组合调整

- `@/features/capabilities/ui/PluginCollectionPage.js`：`PluginCollectionPage(props: PluginCollectionPageProps)`，由真实 `AppPanes.PluginsPane` 调用；`WorkspaceRoutes` 传入现有 bridge、启停回调、清单与路由。
- `@/features/capabilities/model/plugin-install-flow.js`：`new PluginInstallFlow(bridge: PluginManagementBridge)`；`getSnapshot()/subscribe(listener)`，`inspect(source)/confirm()/reconcile()/cancel(): Promise<void>`。确认只发送 candidateId/generation/token，取消在途互斥；确认应答丢失进入 uncertain，回读账本后才认定结果。
- `@/features/capabilities/data/plugin-management.js`：管理 DTO、`installPreviewOf(unknown)`、`installReceiptOf(unknown)`、`readPluginDrafts<T>(bridge, kind): Promise<PluginDraftDocument<T>>`；无宿主内部包依赖，无存储路径拼接。
- `@/features/capabilities/application/use-plugin-resource.js`：`usePluginResource<T>(load, revision?)`，返回 status/value/refresh；新连接与目录失效代际丢弃旧结果，手动回读保留现有草稿版本。
- `@/app/composition/PluginSettingsShell.js`：`PluginSettingsShell({title,visible,onBack,children})`。使用现有注册接口，不修改 S1a 原语。通过 React portal 放到工作区 inert 区之外，保留 antd/公开界面上下文；`AppWorkspace` 仅将有效插件设置页纳入现有 `settingsOpen` 判定。原生窗口控制仍可用；打开全局设置时隐藏插件设置壳，避免两层设置同时接收 Esc。
- `WorkspaceRoutes` 的插件集合在进入配置时 hidden/inert 保留挂载，避免丢搜索、页签、来源和详情。`CapabilityReason`/`CapabilityEnableAction` 仅导出复用原政策显示，没有另算启停或运行生效判据。
- 宿主 `pluginInstallationServiceOf(host: ToposHost): ReturnType<typeof createPluginInstallationService>` 补显式返回类型：修复 `tsc --declaration` 对匿名类私有成员的 TS4094，未改运行语义。

没有新增依赖、lockfile、RPC 或持久化格式；没有修改 S1a 公共原语。S7 的统一重启查询与重启执行接口在当前分支尚未提供，S5 只显示账本已提交后的重新打开提示，不新增另一套忙碌判据或退出动作。

### 验证

| 命令                                                                                                           | 结果                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter '@topos/app^...' build`                                                                         | 依赖产物补建通过；首次 App typecheck 的依赖缺失已排除。                                                                      |
| `pnpm --filter @topos/app test test/features/capabilities test/app/composition/settings-registration.test.tsx` | 4 文件、13 用例通过。含确认互斥/取消、丢失应答回读、阻断候选、连接代际、草稿冲突保留输入、来源旧预览失效、真实 UI RPC 调用。 |
| `pnpm --filter @topos/app typecheck` / `pnpm --filter @topos/app lint`                                         | 通过。                                                                                                                       |
| `pnpm --filter @topos/host test test/plugin-install-rpc.test.ts test/plugin-management-drafts.test.ts`         | 2 文件、7 用例通过。                                                                                                         |
| `pnpm --filter @topos/host build` / `typecheck` / `lint`                                                       | 通过；声明导出错误已修正。                                                                                                   |
| `impeccable detect --json <本片 UI 目标>`                                                                      | 机械扫描返回空 findings；不替代渲染或设备验收。                                                                              |
| `git diff --check`                                                                                             | 通过。                                                                                                                       |

本轮 TDD 另复现并修复：取消回执在途时再次确认（1 条红→绿）；地址编辑后晚到的旧预览仍允许保存（1 条红→绿）。测试断言调用、身份/版本、状态和动作，不断言文案或颜色。

变异：将 `plugin-install-flow.ts` 的确认门禁 `preview?.canInstall !== true` 替换为仅检查 preview 存在，运行模型用例，**5 条中 1 条失败、4 条通过**；还原后 5 条通过。变异前后文件 SHA-256 均为 `511f773a2ca1f44bf3d01e5fb829cb7cea76cd66e6ca818bed2d53c229bc2f26`，已逐字节核对还原；之后仅做格式整理及完整相关回归。

### 待真机与汇聚验证

- Vite 唯一一次启动尝试被 `listen EPERM: operation not permitted 127.0.0.1:5185` 阻止。没有绕过沙箱、重复换端口或将源码静态核对称为运行验收；未获得浏览器/桌面截图。
- 需 macOS/Windows 核对全部场景亮暗、580px 窄窗、长名称/依赖、弹窗滚动与底部可达、菜单键盘、嵌套 Esc、焦点归还、配置保留/失活卸载、减少动态与减少透明。93 还需与 S7 真实壁纸合并复验稳定实底。
- 真实本地插件目录需从产品入口完成检查→取消/失败→重新检查→安装→关闭并重开→发现/运行；本机原生目录选择器、网络断线和进程崩溃仍需设备验证。
- S7 合入统一重启接口后接入同一忙碌结果与安全执行；当前无按钮声称可以安全重启。无需追加产品口径裁决。

阶段 B 检查：`sumi run check --tier delta --base 76b54dbee9622bef9e8e22b5dbdb903d765408e2` 已通过（`check#r20261127003033799-8b0c32`）；随后补齐全局设置覆盖时的壳失活条件，并再次运行最终检查，结论见交付回复。
