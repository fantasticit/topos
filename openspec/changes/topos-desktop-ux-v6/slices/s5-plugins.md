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
