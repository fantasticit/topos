# S8 存储实施回执

日期：2026-11-26。范围：C12、C13、C14，场景 28、98、146–160。**能力层及界面主体已落地，但整片尚未完成验收，不能按可发布完成态汇聚。** 门禁修复后源码已能正常写入；本回执替换此前“源码未写入”的阶段 A 记录。

## 1. 已实现的能力与真实接线

### C12：目录偏好与占用

- 当前用户的版本化 JSON 偏好，经 `userDocKey(userId, 'desktop-storage', ...)` 与既有 DocStore 保存；revision 在排他临界区核对，拒绝过期覆盖，不修改 S7 的 desktop/config.json。
- 三类位置、备份位置、提醒政策独立保存。绝对路径、规范路径、受保护数据根、目录类型和实际写入权限校验；选择器取消不保存，不移动旧文件。
- `session.create` 已接入无显式工作区的新任务位置解析；显式工作区保持原 root。新工作区创建消费 projects 偏好；目录及真实 RPC 行为已用临时文件树验证。
- exports 偏好已提供给读取端；**S2 任务导出入口尚未消费，不能声称导出默认位置闭环**。
- 当前用户实际文件计量区分历史、维护备份与其他文件；未知计量为未知，不用零代替；不把共享缓存和外部备份位置归入当前用户汇总。

### C13：自动归档

- 默认关闭、7／30／90 天，后台服务存活期间定期检查；“立即检查”走同一服务。
- 只读核对活动、修改时间、运行、审批、队列、派发、查看、置顶、派生、贡献保留原因与窗口保护。
- 归档沿用既有唯一标记；保留历史和原文件。恢复任务时持久记录恢复时间，重新计算闲置期，不立即归档回去。
- 政策在写前重读；手动检查和周期检查串行。关停会阻止后续归档并等待在途检查，后台服务的正常关停及启动失败收场均已接线。
- 自动操作页注册到设置壳，归档设置可导航。计划任务没有已合入的真实导航契约，当前明确不可用，不推断插件名称或伪造入口。

### C14：扫描、安排、备份、恢复和缓存

- 扫描直接只读解析 JSONL，不走可能修复尾部的回放入口；检查首片、连续序号、完整换行和活动事实。取消、部分不可读、无候选及失败分别处理。
- 选择绑定宿主内存快照；安排重验身份、指纹与保留状态，校验无备份和未归档两类确认。请求摘要绑定确认内容，同 requestId 不允许换内容；安排与撤销共享排他。
- 用户级计划／回执持久化；只有后台服务启动入口 claim，重开窗口不执行。已 claim 的旧计划只根据同 id 存储回执续收尾，不重新扩大选择。
- core 本地维护端口复用既有跨进程文件租约；本地文档事务、事件读写及发布通过同一闸。可能修复日志的读取同样检查维护状态。CLI 经既有 ProcessContext 装配自然参与，无单独复制后端。
- 当前运行时首次访问前登记进程身份；提交前发现另一活跃登记进程即拒绝，损坏的登记记录也拒绝。不使用即时 events.drop 代替维护事务。
- 指纹快照、源卷／备份卷空间检查、独立备份目录、逐文件 SHA-256 校验与 manifest；备份不能落入候选树。暂存移动后再次校验，commit 前回滚、commit 后续清尾、回执幂等；原件与回滚材料同时缺失时保留 journal 并封锁写入。
- 已清理历史的持久栅栏阻止当前受支持写者复活旧历史；仅移动平台允许的所选历史文件，不递归删除会话树；未知文件及扩展历史保守保留。
- 缓存提供方通过独立的声明式维护贡献登记；令牌绑定提供方及插件代，清理前重验代次，逐项记录变化／在用／不可用／失败。停用后不调用新代来兑现旧令牌。
- 首个真实缓存适配确认旧缓存为本机共享目录：只读实测容量，拒绝符号链接，不枚举其他用户的内容，也不授予当前用户删除权。这是按 spec 的共享缓存降级，并非伪造可清理类别。
- 清理／归档变化发出 `catalog:storage` 失效通知；任务列表重新读取。使用统计仍依保留日志，不新增累计账本。

## 2. 场景实现与验收状态

| 场景          | 实现位置／行为                                                        | 未闭环或偏离                                                                   |
| ------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 28            | StorageCenter，设置页通过 defineSettingsPages 替换占位                | 未做实际亮暗／窄窗截图验收；备份位置暂为独立分组，尚未收敛为 v6 六组结构       |
| 147、148      | StorageDirectoriesSection：目录、选择、确认、打开                     | 导出位置缺 S2 消费；新任务 UI 仍需 S2 按真实工作区归属接线                     |
| 149           | ArchivePolicySection：政策、立即检查、真实摘要                        | 多窗口完整保护发布者缺席时安全保留                                             |
| 146           | AutoActionsCenter：归档导航、计划任务不可用态                         | 等待 S6 提供真实导航，不实现其调度能力                                         |
| 150、151、152 | HistoryMaintenanceSection：实际扫描、取消、筛选失效、选择、错误和空态 | 当前 UI 控制连接未获完整保护快照时返回 partial，禁止安排；无大集合分页         |
| 153、154、155 | 同一确认控制器；两类确认、备份开关及真实位置保存                      | 未完成真机权限、离线卷和跨卷空间验收                                           |
| 156           | CleanupReceiptPanel：持久安排、撤销、稍后执行说明                     | S7 的忙碌检查与真实重启桥未合入；不提供模拟重启按钮                            |
| 157、158      | 持久回执、逐项结果、逻辑字节、已验证备份位置                          | 恢复受阻会阻止服务正常启动；当前 UI 只能显示断连，缺只读恢复状态入口           |
| 98、159、160  | CacheManagementSection：预览、类别选择、二次确认、逐项结果            | 当前真实提供方为共享只读缓存，选择态不授权删除；可清理流程由中性提供方用例验证 |

以上是“已实现的页面／状态结构”，**不是 17 场景均已验收通过**。所有界面使用 S1a 分组、行、控件、集合选择与编辑浮层及主题 token；未新增自制设置壳。没有复制设计包的金额、容量、设备、编号等样本事实。

## 3. 公共接口交付

### 平台与宿主

| 导入路径                                        | 签名／说明                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@topos/core/deploy`                            | `createLocalHistoryMaintenance(root: string, fault?: (stage: 'prepared'                                                                                             | 'moved'                                                                              | 'committed') => void): LocalHistoryMaintenancePort`                          |
| 同上类型导出                                    | `HistoryFileSnapshot`、`HistoryMaintenanceReceipt`、`LocalHistoryMaintenancePort`                                                                                   |
| 本地维护端口                                    | `snapshot(directory, names)`、`execute(id, snapshots, backupDirectory?)`、`receipt(id)`、`recover()`，均为 Promise；root 与授权范围由宿主装配，不接收客户端任意路径 |
| Host `src/storage/directories.ts`               | `resolveNewTaskLocation(runtime, userId, id): Promise<string                                                                                                        | undefined>`；`createRecommendedProjectDirectory(runtime, userId, id): Promise<string | undefined>`；`validateStorageDirectory(runtime, candidate): Promise<string>` |
| Host `src/storage/history-startup.ts`           | `runPendingStorageMaintenance(host: ToposHost): Promise<void>`，main.ts 在开放监听前调用；恢复在插件启动前先执行                                                    |
| Host `src/storage/protection.ts`                | `registerStorageProtectionConnection(host, signal): void`；`publishStorageProtection(host, signal, params): Promise<{revision:number}>`                             |
| App `src/features/storage/index.tsx`            | `useStorageSettingsPages(call: StorageCall                                                                                                                          | undefined, connectionKey: object                                                     | undefined)`；连接身份改变会重建作用域并丢弃迟到结果                          |
| App `src/features/storage/data/storage-port.ts` | `createStoragePort(call, connectionKey?): StoragePort`；完整客户端签名在相邻 `model/types.ts`                                                                       |

已登记真实 RPC：

- `storage.preferences.read/update`、`storage.directory.reveal`、`storage.usage.refresh`。
- `storage.archive.status/run`。
- `storage.protection.publish`：当前用户从连接推导；参数 `{source, revision, complete, refs:[{workspaceId,sessionId}]}`，source 应为稳定窗口身份，revision 单调增加，refs 是当前窗口查看／草稿／置顶等保护集合，不含正文。宿主按全部连接并集保护，未发布连接为未知；已发布保留项断连后仍持久保留。
- `storage.history.scan/status/cancel/schedule/plan/cancel-plan/receipts`。
- `storage.cache.preview/clear`。
- 失效事件为既有 `catalog` 信封的 `change: 'storage'`；S9 可据此重新读取，不修改独立统计事实。

### 维护贡献协议（S8 owner，S9 可消费）

公开导入 `@topos/plugin-node-api`：

- `STORAGE_MAINTENANCE_KIND = 'storage-maintenance'`。
- `StorageMaintenanceContext = {process: ProcessContext; userId: string}`。
- `StorageMaintenanceContribution = {protocolVersion:1; retention?(context, ref): Promise<readonly string[]>; preview?(context): Promise<readonly StorageCacheEntry[]>; clear?(context, entry): Promise<'deleted'|'changed'|'in-use'>}`。
- `StorageSessionRef = {workspaceId, sessionId}`。
- `StorageCacheEntry = {id,title,bytes?,fingerprint,clearable,reason?}`。
- manifest 新增可选 `declares.storageMaintenance: [{id}]`，校验唯一标识；激活按 `registrar.register('storage-maintenance', id, contribution)` 登记，随原有插件代撤销。**不借用 provided-slot 描述符协议**。
- 首个 owner 适配位于 `packages/topos-plugin-document-render/src/storage-maintenance.ts`，入口及 manifest 均已登记。平台源码没有引入该插件的标识或缓存目录。
- 当前协议绑定插件代与用户身份，**尚未向回调签发独立的 PluginDataScopeHandle／scope epoch，跨作用域失效的完整契约仍需补完**；不可把现有中性用例当作整个 D3 生命周期验收。

## 4. 测试与命令结果

未运行全仓测试，不新增依赖，不改 lockfile，不提交或推送。TDD 已记录：偏好／维护模块缺失时 Red；历史扫描模块缺失时 Red；维护清单未知字段时 Red；关停期间仍归档的行为用例 Red，修复后 Green。

| 命令／范围                                                                                                                                                                                                                                                                                       | 本轮结果                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @topos/core exec vitest run test/store/local/history-maintenance.test.ts test/composition/seam-construction.test.ts test/store/persistence-boundary.test.ts test/composition/process.test.ts test/composition/workspace.test.ts test/composition/storage-purposes-wiring.test.ts` | 6 文件、38 用例通过                                                                                                                                              |
| `pnpm --filter @topos/host exec vitest run test/storage/preferences.test.ts test/storage/history.test.ts test/storage/cache.test.ts test/storage/auto-archive.test.ts test/storage/directories.test.ts test/archived-tasks.test.ts`                                                              | 6 文件、24 用例通过                                                                                                                                              |
| `pnpm --filter @topos/app exec vitest run test/features/storage/ui/history-maintenance-section.test.tsx test/app/composition/settings-registration.test.tsx`                                                                                                                                     | 2 文件、4 用例通过                                                                                                                                               |
| `pnpm --filter @topos/plugin-contract exec vitest run test/manifest.test.ts`                                                                                                                                                                                                                     | 37 用例通过；新增维护声明测试先红后绿                                                                                                                            |
| `pnpm --filter @topos/plugin-runtime exec vitest run test/activation.test.ts`                                                                                                                                                                                                                    | 23 用例通过                                                                                                                                                      |
| `pnpm --filter @topos/plugin-document-render exec vitest run test/storage-maintenance.test.ts test/plugin-entry.test.ts test/domain-neutral.test.ts`                                                                                                                                             | 3 文件、6 用例通过                                                                                                                                               |
| 对上述 7 个受影响包执行 typecheck、lint                                                                                                                                                                                                                                                          | 分批退出 0；关停及连接身份修订后另补 Host／App typecheck 与 lint                                                                                                 |
| 依赖产物构建                                                                                                                                                                                                                                                                                     | core、plugin-contract、plugin-node-api、plugin-runtime、host 所需 doctor／experts／model-catalog，以及 app 所需 ui／plugin-ui-api 构建退出 0；只为缺失产物补构建 |
| impeccable detect 指向本片 UI                                                                                                                                                                                                                                                                    | 修正字号为主题档位后退出 0；只作静态检查，不替代截图或真机                                                                                                       |
| `git diff --check`                                                                                                                                                                                                                                                                               | 退出 0                                                                                                                                                           |
| `sumi run check`                                                                                                                                                                                                                                                                                 | 首次因运行期间源码变化被判输入不可信；收尾稳定后退出 0，`PASS check#r20261127010930874-495248 tier=delta`；仅有贡献清单变更的 info 提示                          |

Sumi 的受保护路径提示对应提供方 package.json 新增维护贡献声明；未修改依赖、lockfile 或守卫。Sumi 通过只代表本轮 delta 检查通过，不消除下列未完成项或替代真机验收。

### 启动联调的真实阻塞

将 `test/daemon-lifecycle.test.ts` 与 `test/startup-phases-wire.test.ts` 加入 Host 定向命令后：总计 54 条，28 通过、26 失败，失败都发生在临时数据根的端口探针阶段。读取 `test/support.ts` 发现探针把全部监听错误归为“端口占用”；独立 Node `net.createServer().listen(0, '127.0.0.1')` 返回：

```json
{ "code": "EPERM", "syscall": "listen", "address": "127.0.0.1" }
```

这是当前沙箱禁止本机监听的证据。没有放宽夹具、改守卫或重复重试同类启动用例；需要具备监听权限的环境复验。不能据 24 条存储／归档用例声称后台服务真实启动联调已通过。

### 变异检验

- 变异点：`store/local/history-maintenance.ts` 的候选指纹检查，临时增加 `|| true` 使变化候选被误认未变化。
- 变异运行：仅 `test/store/local/history-maintenance.test.ts`；当时 5 条中 **1 条失败、4 条通过**，退出 1，变化内容保留用例杀死变异。
- finally 中逐字节还原并比较原始字节；该次还原 SHA-256：`f50cfb19dfac00e0304fac16491d12b89d6d4d6b186e270f575e6796e25c86ff`。
- 此后正常增加恢复缺失材料与活跃运行时用例，当前核心套件 7 条 Green。上述 hash 指变异当时的还原版本，不冒充后续修订文件的最终 hash。
- 临时日志／机器报告：`/tmp/s8-mutation.log`、`/tmp/s8-mutation.json`，不纳入产品。

## 5. 未完成、阻塞与汇聚要求

1. **S2 保护发布者尚未合入。** 当前产品的控制连接保持未知保护状态，扫描返回 partial，安排按钮不可用。S2 必须从真实查看／草稿／置顶作用域发布完整快照；不能用空数组或强制 complete 模拟接线。
2. **S2 标题与导出消费尚未闭环。** 未依赖不存在的 task-title reader；含未知任务元数据的历史保留，不猜其语义。S2 合入后再消费其唯一标题 reader、纳入受授权平台文件，并完成导出默认目录与对应新任务 UI。
3. **S6 计划任务导航、S7 忙碌检查／实际重启桥缺席。** 页面已做明确不可用／稍后执行状态，没有复制调度或重启能力。
4. **D2／D3 不可按完整安全验收签收。** 目前验证了当前源码写者的共享闸、登记进程阻止、字节恢复及代次令牌；旧二进制未登记写者、真实双进程长期运行、独立 scope epoch 与停用时在途清理的完整排空尚未证明。当前 UI 因第 1 项仍不允许安排，汇聚时不可仅补一个空保护快照就放开破坏性清理。
5. **视觉及额外状态的事前证据不足。** 已读原 42 张亮暗／窄窗／长图，当前又核对 028／151／153 图；未生成实现截图或补齐图稿外部分失败／恢复受阻的事前初稿，不把已有实现截图冒充事前设计。六组结构偏离、长集合分页、键盘与亮暗窄窗仍需修订及验收。
6. **完整崩溃矩阵、备份磁盘故障及原生联调未完成。** 只覆盖已列明的 prepared／moved／committed 故障点、变化、符号链接、候选内备份、原件和回滚同时缺失；没有伪称 ENOSPC、卷卸载或每次 journal 写入均已验证。
7. **人工恢复仍需维护步骤。** 备份可逐字节核对，但恢复既有历史还涉及持久写入栅栏；未提供一键恢复，也未完成面向维护人员的端到端恢复演练。

需指挥协调合入 S2／S6／S7 后继续本片，不建议把这些缺口当作“仅真机附件待补”。旧写者兼容范围、完整 scope epoch 协议及恢复入口需 S8 继续完成；不是要求用户重新确认已授权的产品边界。

## 6. 真机／可监听环境复验

- macOS／Windows：目录选择取消、权限变化、离线卷与跨卷备份、源卷／备份卷空间不足、Windows rename／文件占用。
- 后台服务真实重启、忙碌屏障、多窗口保护并集／断连／重连、活跃 CLI 与旧版本写者；只重开壳不得 claim。
- 提交前回滚、提交后续清尾、回执重建、人工备份恢复与写入栅栏；未选历史、原文件、媒体、附件和其他用户不变。
- 亮暗、580px 窄窗、长路径与同名任务、大集合、空／载入／失败／无结果／未连接、Tab／Enter／Esc 与焦点归还、减少动态／透明。
