# S8：存储目录、自动归档、扫描与可撤销清理

日期：2026-11-26。阶段：事前规格提案，待指挥审阅，不是产品实现或验收回执。能力项 **C12、C13、C14，共 3 项**；负责 **17 个场景**。本阶段只新增本文件，不改产品代码、公共接口、依赖、设计原件或其他切片文档，不运行测试、构建、`boundary confirm`、`run check`，不提交或推送。

## 1. 边界与证据

遵守本 change 的 `design.md`「支持范围／口径裁决」、`gap-analysis.md` §3、§4 S8，以及项目架构、插件边界、测试、UX 原则、产品措辞和主题规则。下文“必须”描述拟实现契约；“现有”只用于已读到的源码事实；提案接口不是已存在的导出，待裁决事项未经接受不得直接实现。

### 1.1 设计依据

设计包根 D（只读）：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。

- 场景主清单：D 的 `assets/v6/routes.csv`。本会话已查看本片所有 `frames/{light,dark}-{028,098,146..160}.png`，以及 `narrow-{light,dark}-{16,17,18}.png`、`{light,dark}-storage-full.png`，共 42 张图。
- 字段与交互依据：D 的 `assets/v6/ux6-system-pages.js` 中 `ux6Storage`、`ux6ScanResult`、`ux6Directory`、`ux6Additional`；`ux6-dialogs.js` 的目录、备份、清理确认、记录、缓存分支；`ux6-controller.js` 的扫描、条件失效、选择、确认、安排及撤销；旧缓存类别选择见 `settings-dialogs.js` 的 `cache`。
- 保留单列设置分组、目录与右侧操作、只读占用摘要、就地扫描结果、确认浮层。壳、集合结构、控件、浮层、焦点、主题 token、背景合成均**依赖 S1a 的对应原语**，不另设计替代品。`slices/s1-interfaces.md` 当前尚未合入，正式导出名以合入后的文档为准。
- 146 按 design.md 裁决只汇集自动归档和计划任务入口，不做设备操作。清理撤销仅指执行前取消安排；完成后无一键撤销。外部备份／远程存储能力不在本片，只写明确未连接态。

### 1.2 Topos 现状证据（仓根相对路径）

| 路径                                                                                                                        | 已确认事实及规格影响                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-core/src/scope/home.ts`                                                                                     | layout 派生用户／工作区／会话路径，主版本决定会话目录名；`TOPOS_HOME` 是全局数据根，不能用修改它冒充三个目录偏好。                                      |
| `packages/topos-core/src/composition/workspace.ts`                                                                          | `listSessionEntries` 通过首个事件分片识别会话；不是任意目录都列成任务。已有工作区作用域不能被设置页静默重定位。                                         |
| `packages/topos-core/src/store/types.ts`                                                                                    | EventStore／DocStore／BlobStore 三面不同；drop、stat、runExclusive 为可选；没有已确认的快照／清理事务接口。原子文档写不等于跨文件事务。                 |
| `packages/topos-core/src/store/local/{event-store,event-stream-exclusive,doc-exclusive,doc-store}.ts`                       | 本地分片追加／发布有跨进程租约；drop 递归删除整条流目录；不能直接作为可恢复清理事务。                                                                   |
| `packages/topos-host/src/{archived-sessions,archived-tasks}.ts`                                                             | 归档事实是 archived 标记，兼容旧值 `1` 和损坏但存在的标记；恢复撤标记；归档列表保留 unreadable；永久删除调用 events.drop。复用唯一归档事实。            |
| `packages/topos-host/src/{workspace-creation,workspace-registry,control}.ts`                                                | 工作区创建可传 root；session.create 只有会话／工作区身份，没有独立执行目录。偏好必须由真实创建／导出入口消费。                                          |
| `packages/topos-host/src/{main,single-instance,session-lock,held-locks}.ts`                                                 | 后台服务可在壳退出后存活；服务单实例、会话 pid／holder 锁不能单独证明所有 CLI／存储写者排他。                                                           |
| `packages/topos-host/src/{types,session-table,session-list,session-order,session-logs}.ts`                                  | 相位包含 idle／running／queued／needs-input／error；另有派发中窗口；盘上恢复列表可投影 idle，不能据此证明无未解决请求。列表按创建时间排，不是闲置时间。 |
| `packages/topos-host/src/desktop-config.ts`                                                                                 | desktop/config.json 是既有配置且归 S7；S8 用独立文档，不改其结构。                                                                                      |
| `packages/topos-app/src/platform/desktop/pick-folder.ts`                                                                    | 有原生选择与宿主浏览降级；取消返回 undefined；浏览器目录 basename 不是绝对路径。                                                                        |
| `packages/topos-plugin-contract/src/storage-declaration.ts`                                                                 | 声明只有 scope／purpose／dataDir，用于保护目录说明，不包含缓存重建或删除授权。                                                                          |
| `packages/topos-plugin-node-api/src/{data-scope,extension-slot-access}.ts`、`packages/topos-host/src/plugin-data-scopes.ts` | 有 owner／epoch、失效、扩展槽和 quiesce／close 生命周期；拟新增维护贡献复用这些接缝。                                                                   |
| `packages/topos-document-render/src/cache.ts`、`packages/topos-plugin-document-render/src/renderer-source.ts`               | 有内容寻址缓存、作业目录、近期使用保护及自动回收；尚不等于公开的用户触发清理能力。适配归 owner，平台不得依赖渲染库或硬编码目录。                        |
| `packages/topos-host/src/{session-logs,stats-metrics}.ts`                                                                   | 现有统计可从会话日志聚合；删除历史可能影响统计，须与 S9 对齐，不偷偷增加累计数据库。                                                                    |

此表是治理文档证据，不是平台代码可复制的插件清单。平台源码、测试、注释、CSS 不得点名具体插件；测试用中性提供方。插件只经公开 dataDir／作用域维护自己的数据，不能读取平台内部、自拼布局或跨插件直写。

### 1.3 Cindy 对标证据

参考根 C（只读）：`/tmp/topos-cindy-ux-reference/apps/desktop/src/`；机制摘要见本 change 的 `cindy-capability-research.md`。

| C 下路径                                                                                                       | 机制及取舍                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `renderer/components/settings/{DialogueDirectorySection,TaskExportDirectorySection,StorageManagementCard}.tsx` | 目录选择／打开、分项占用、刷新、备份位置、扫描与确认；Topos 不照搬 Electron API 或样本值。                                                                                                         |
| `shared/taskManagement.ts`、`main/task-management/{store,eligibility,engine,scheduler}.ts`                     | 默认关、7 天，服务端接受 1–365；owner 保护快照、近期恢复、查看／草稿／置顶／运行／等待排除，锁内重读和写前检查、策略版本失效、批次回执。Topos UI 按 v6 仅提供 7／30／90 天，不复制其领域排除词表。 |
| `main/localDb/ipc/maintenance.ts`                                                                              | 只读扫描、未归档项与无备份分别确认、备份目录授权绑定 owner、安排请求；Topos 保留选择到确认的服务端校验，不信任 URL 演示参数。                                                                      |
| `main/localDb/{maintenanceStore,dbSlimmingStartup,dbSlimmingMaintenance}.ts`                                   | 持久请求／结果、writer lease 后正常开库前维护、备份、副本、VACUUM INTO、校验、替换、分阶段恢复。Topos 使用 JSONL，不引入 SQL／VACUUM，只迁移安全时序和恢复不变量。                                 |

## 2. 场景清单及图稿偏离

以下组件是规划名，均位于 `packages/topos-app/src/features/storage/`。原型 `database` 定位参数可保留为旧锚点别名，业务状态只读宿主，不能用 query 指定成功。

| id  | 场景 → 页面／组件                                             | 偏离及原因                                                                                                   |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 28  | 设置·存储 → StorageCenter                                     | 保留六组纵向结构；“数据库”改为“任务历史”；容量、路径和类别来自真实能力，未知不填 0，提醒阈值不照抄样本初值。 |
| 98  | 弹窗·缓存清理 → CacheCleanupDialog 选择态                     | 保留类别勾选与取消，移除样本容量／固定虚构类别；与 159／160 共用快照。                                       |
| 146 | 设置·自动操作 → AutoActionsCenter                             | 按 design.md 保留两类入口；计划任务由贡献导航取得，移除原型专有路由；缺贡献明确不可用。                      |
| 147 | 存储·目录位置 → StorageDirectoriesSection                     | 三类偏好独立；真实路径或未设置；对话目录语义待 D1，不能承诺未接线能力。                                      |
| 148 | 存储·更改目录 → StorageDirectoryDialog                        | 真实选择／校验／确认；“查看位置”实际打开目录，不像原型再次进入更改；不迁移旧文件。                           |
| 149 | 存储·自动归档 → ArchivePolicySection                          | 默认关，7／30／90 天；增加真实执行／保留／失败摘要与恢复入口，不只排除 running。                             |
| 150 | 存储·数据库扫描 → HistoryMaintenanceSection／HistoryScanPanel | 命名为扫描任务历史；真实进度与取消，不能以两帧渲染模拟扫描。                                                 |
| 151 | 存储·扫描结果 → HistoryCandidateList                          | 真实标题、工作区、活动时间、逻辑字节；选择绑定快照；无候选与部分不可读分开。                                 |
| 152 | 存储·扫描失败 → HistoryScanPanel 失败态                       | 原位重试，具体原因与下一步；取消不是失败，部分失败不是完整结果。                                             |
| 153 | 存储·清理确认 → HistoryCleanupDialog                          | 真实所选集合、备份范围／位置、下次后台服务启动执行、撤销边界；未归档项另有确认。                             |
| 154 | 存储·未启用备份确认 → 同上无备份态                            | 保留显式勾选；宿主校验并绑定选择摘要；临时回滚材料不称用户备份。                                             |
| 155 | 存储·备份位置 → BackupDirectoryDialog                         | 真实本机目录、权限及空间校验；仅备份所选历史的提案须 D4 裁决，不暗示整机备份。                               |
| 156 | 存储·等待重启清理 → PendingCleanupPanel                       | 去掉模拟重启按钮；真实撤销、稍后执行与经忙碌检查的后台服务重启。只重开壳不执行。                             |
| 157 | 存储·清理完成 → CleanupReceiptPanel                           | 只能由持久回执触发；完成／部分／失败／恢复受阻分开；扫描估计不能冒充释放量。                                 |
| 158 | 存储·清理记录 → CleanupReceiptDialog                          | 真实时间、逐项结果、备份存在性、空间及恢复状态；无完成后一键撤销。                                           |
| 159 | 存储·缓存预览 → CachePreviewDialog                            | 仅展示注册 owner 能证明的缓存；没有提供方即空态，不固定造图片／缩略图类别。                                  |
| 160 | 存储·缓存清理确认 → CacheCleanupDialog 确认态                 | 与 98 共用控制器；执行前重验，跳过变化／在用项，刷新实测占用，无演示成功。                                   |

图稿外的部分失败、断连、恢复受阻状态，本阶段定义行为；实现前由 S8 补对应事前 UX 三帧及减少动态效果版，不能声称原图已覆盖。现有图稿作为事前视觉依据，后补不能伪称事前设计。

## 3. 共用 owner、作用域、持久化与公共接口

### 3.1 归属与持久化

- 宿主拥有目录偏好、计量聚合、自动归档政策／记录、历史清理计划／回执；存储层拥有快照、文件一致性、排他和恢复原语；Tauri 仅提供目录选择／打开／进程重启桥；App 只持有未确认表单和选择，不作删除事实来源。
- 当前用户从已认证宿主连接推导；写 RPC 不接受任意 userId／home。范围为当前用户、本机数据根及其全部工作区，或显式所选工作区子集；不能以 selectedWorkspaceId 兜底扩大清理范围。会话 ref 必须含 workspaceId＋sessionId，运行期状态不得跨用户复用。
- 宿主新文档经 `userDocKey(userId, 'desktop-storage', ...)` 和 process.docs 读写，属于宿主专责命名空间：`preferences.json`、`archive-state.json`、`cleanup/pending.json`、`cleanup/receipts/<id>.json`，均为版本化 JSON。单文档读改写使用 runExclusive；跨文件顺序由 journal 保证，不能靠“写入原子”替代事务。不改 S7 的 desktop/config.json。
- schemaVersion 与 protocolMajor 分开；未知 schema、协议主版本不符、损坏 JSON 或身份不符，保留原件、停止破坏性写入，不按空默认计划删除。文档无正文／凭据，备份按历史内容的私有权限保存。
- 启动前维护由 S1 组合根显式装配同一 DocStore 实现及 layout 交给 S8 服务，不能另装第二个后端。备份字节和临时回滚材料由本地维护适配器处理，宿主政策模块不自行递归 rm 数据根。

### 3.2 拟新增接口（不是现状，正式名称待冻结）

| 接口                                          | 输入／输出与调用者                                                                            | 缺席／协作                                                                           |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| storage.preferences.read/update               | revision、目录／提醒／归档 patch、expectedRevision；设置页调用                                | S8 导出 handlers，S1 登记；冲突重读，不丢其他字段。                                  |
| storage.directory.validate/reveal             | kind、候选路径或宿主选择凭据；规范路径与状态；目录浮层调用                                    | reveal 只接 kind／backupId，不接受任意待打开路径。复用既有选择器。                   |
| storage.usage.refresh/get                     | operationId、checkedAt、parts 与 completeness；占用分组调用                                   | 迟到结果受连接代次约束；未知不当零。                                                 |
| storage.archive.read/update/reset/status      | policy revision、enabled、days、最近摘要；149 调用                                            | 宿主独立归档政策，不重写计划任务调度。                                               |
| storage.protection.publish                    | 窗口身份／代次、viewed／drafts／pinned 的 ref 集合，无正文；S2 发布                           | 多窗口并集；保护未知则保留；服务失效不把缺席当空。                                   |
| storage.history.scan/status/cancel            | filters、scanId、分页 cursor、候选快照、issues；150–152 调用                                  | 取消幂等；分页绑定同快照，重连重读。                                                 |
| storage.history.schedule/cancel-plan/receipts | scanId、候选 ids、摘要、备份与两类确认；153–158 调用                                          | 服务端重验，重复 requestId 幂等，撤销／claim 共享排他。                              |
| storage.cache.preview/clear/status            | owner 绑定 opaque token、ids、revision、逐项回执；98／159／160 调用                           | 平台只调用中性提供方；缺贡献空态。                                                   |
| LocalHistoryMaintenancePort（D2）             | measure／snapshot／verify／prepare／commit／rollback／recover，稳定 ref 与 manifest；宿主注入 | 需存储层新增公开端口。现有 EventStore 无这些方法；未接通排他／恢复能力不得安排删除。 |
| StorageMaintenanceContribution（D3）          | owner／scope epoch、readUsage、previewCache、clearCache、historyRetention                     | 拟新增中性贡献；复用作用域失效，不把旧 storage 声明当删除许可。                      |

S1a 提供设置／集合壳、控件、导航贡献和主题原语；这里不定义替代注册器。S2 消费目录默认值、发布保护快照并接真实新建／导出链。S6 提供计划任务导航贡献，S8 不 import 具体插件。S7 保持原桌面配置 owner。S9 消费历史变更以刷新用量；事件形状可用 `{revision, workspaceIds, reason:'history-cleanup'}`，不含正文，具体事件登记交 S1。

## 4. C12：目录偏好与存储占用

### 4.1 数据形状及消费语义

拟定 `StoragePreferences = {schemaVersion:1, revision, directories:{dialogue?, projects?, exports?}, historyWarning:{thresholdBytes?, muted:false}, archive:{enabled:false, days:7}, backupDirectory?}`。目录项为 `{canonicalPath, displayPath, validatedAt}`；当前可用性另行检测，曾经校验不代表永远可写。偏好属于当前用户／本机；对象创建时固定实际位置，之后更改不影响既有工作区、会话、文件和导出。

1. dialogue：只针对未显式选择既有工作区的新任务默认位置。session.create 不能独立改 root；推荐 S2 明确创建使用此父目录的独立工作区后建会话。在既有工作区新建会话仍使用原 root，界面说明。此语义待 D1，不能仅存字段就宣称新任务生效。
2. projects：新建工作区／项目选择器的推荐父目录；S2 创建唯一子目录，再传给 `createHostWorkspace(..., root)`。只作新建推荐，不自动改变运行工具的写入范围。任务内创建项目没有真实入口时明确不可用，不造成功反馈。
3. exports：S2 版本化任务导出的默认位置；未设置则每次选择。独占创建唯一文件，同名加后缀、不覆盖；部分写入不能发布成功文件。失败保留原任务与既有导出。

`StorageUsage = {revision, checkedAt, scope, parts:[{category:'history'|'files'|'cache'|'backup', bytes?, completeness:'complete'|'partial'|'unknown', issues}], knownBytes, complete}`。分类互斥；Blob／共享文件／重复 token 去重计量。全部应计范围可核对才显示完整总量，否则显示“已统计占用”与缺失范围。计量是逻辑文件字节，不承诺系统可用空间；外部工作区目录不递归算入应用数据总量。原件与媒体无法取得可靠分类时列为文件／未知，不猜测文件扩展名凑媒体统计。

### 4.2 状态、异常与降级

- 入口：设置→存储→文件位置→选择／更改→宿主校验→确认保存→重读。状态 unchanged→choosing→validating→confirming→saving→saved／error；选择取消、Esc、校验失败不写偏好；保存中关闭后重开以宿主为准。
- 宿主校验绝对路径、目录类型、规范化 symlink／junction、可写性和受保护路径；拒绝指向历史／配置／凭据／插件私有目录。必要探测只创建唯一临时文件并清除。保存前及真实使用前再验；卷离线／权限变化时保留偏好并提示重选，不悄悄写到其他位置。偏好路径不等于新增执行授权。
- 占用状态 idle→refreshing→ready／partial／failed／cancelled。取消保留上次读数及时间，重启重新计量即可，不迁移、不修复、不创建被测目录。未知读数不填零；计量服务缺席时明确不可用。
- 提醒只读完整取得的 history bytes。阈值输入采用原型 1–1000 GB 整数范围（GB=10^9 字节），缺省未设置，不把原型 10 GB 当事实。越阈只显示通向扫描的提醒，同一越阈周期不重复；muted 仅隐藏提醒，不触发清理。回落后可再次提醒。
- 原生选择器缺席可用既有宿主浏览；两者都缺席只读展示。外部服务未连接时不显示云容量、同步成功或远程目录。

### 4.3 行为验收

- C12-1：三类不同目录分别被真实新建／导出入口消费，重启一致；只改一个不影响另两个；旧工作区／会话／文件字节与归属不变。
- C12-2：取消、相对路径、文件代目录、权限不足、卷离线、受保护目录、路径别名及使用时权限变化，不产生错误成功或静默回退。
- C12-3：两窗口并发保存以 revision 冲突重读，不丢更新；重复确认不重复创建对象。
- C12-4：真实已知字节＋不可读 owner 返回正确 knownBytes 与 partial；未知不是零；刷新不改被测内容；重复引用不双计。
- C12-5：阈值以下／等于／以上、muted 及未设置只影响提醒，均不调用删除。
- C12-6：同名导出两次得到两个完整文件；中途故障无半成品成功，其他用户偏好和数据不受影响。

## 5. C13：自动归档与自动操作页

### 5.1 数据、owner 与保留判据

宿主拥有 `ArchivePolicy = {enabled:false, days:7|30|90, revision}`，写 preferences.json 的 archive 字段；复位为关／7。归档唯一事实仍是 markSessionArchived／clearSessionArchived，不新增第二个 archived 状态。`archive-state.json = {schemaVersion, restoredAtBySession, lastSweep?, batches:[{batchId, policyRevision, startedAt, finishedAt?, entries:[{ref, archivedAt, outcome, reason?}]}]}` 只存宽限和审计，无正文。

`SessionMaintenanceFacts = {ref, lastActivityAt?, archived, phase, hasPending?, hasBacklog?, protection:'known'|'unknown', keepReasons, fingerprint}`。中性 KeepReason：recent／restored／viewed／draft／pinned／busy／pending／owner-retained／unknown；具体插件保留语义由 owner 贡献，不复制 Cindy 的领域词表。

lastActivityAt 以有效持久事件时刻和实际分片修改时刻的保守最大值为依据；缺失、未来值、日志损坏或读不全均保留。归档标记／扫描／统计不更新活动时间，不能拿 createdAt／attach 时刻替代。恢复登记 restoredAt，至少完整经过当前 days 才可再次自动归档；先登记宽限再撤归档标记，失败宁可保留，不让恢复后立即再归档。

### 5.2 入口、状态与恢复

- 146 的归档设置定位 149；计划任务只使用 S6 经 S1a 提供的真实导航贡献。缺贡献说明不可用，其他归档入口保留；页面不创建计划任务实体、不复制调度器。
- 政策 saving→enabled／disabled，宿主成功才生效；断连重读，不用乐观开关冒充保存。用户切换、策略 revision 变化、作用域失效中止旧 sweep 的后续写入。
- 执行器 disabled→waiting-ready→evaluating→archiving→idle／partial／failed。启动待恢复、保护快照和 owner 保留信息就绪再检查；运行中每天重新判时间，启用／改策略请求检查。应用进程不运行时不承诺系统后台归档。
- 排除已归档、派生会话、running、queued、dispatching、待确认／输入、草稿、正在查看、置顶、owner 保留与未知状态。取得串行闸／跨进程保护后重读，写标记前再验政策 revision、指纹和保护集合。不能调用会中断运行的普通 archiveSession 代替安全筛选。
- S2 多窗口保护集合取并集；已连接窗口尚未就绪／重连保护未知时暂停。插件保留事实未知不能当作没有引用；D3 未就绪时采用保守保留，不能猜测 owner 数据。
- 每项 journal intent→mark→result；崩溃后依据标记核对，重复不改已有 archivedAt。中止不回滚已归档项，批次计数与实际一致；归档集合可逐条恢复。旧批次不得覆盖用户后来的手动归档。
- 不增加 Cindy 的短时批次撤销按钮；本期恢复沿用 unarchiveTask 并写宽限，避免与清理计划撤销混淆。

### 5.3 行为验收与接口

- C13-1：默认关／恢复默认不归档；注入时钟测 7／30／90 天边界，未来／未知活动始终保留。
- C13-2：分别构造运行、审批、队列派发、查看、草稿、置顶、owner 保留；createdAt 再旧也不归档；普通闲置只改标记，事件／文件 hash 不变。
- C13-3：初筛后插入新输入／审批或改策略，写前检查阻止归档；用户切换不写错作用域。
- C13-4：标记成功而结果写失败、处理中断、旧 `1`／损坏标记、恢复宽限均可重复核对，状态不漂移。
- C13-5：多窗口并集、窗口未知、贡献撤销和服务关闭暂停后续写入，不中断用户运行。
- C13-6：从 146 到 149 的真实保存／重开一致；缺计划任务贡献无假入口。S2 提供保护发布；S6 自己拥有计划任务；S8 只拥有归档政策。

## 6. C14：扫描、选择、备份、安排、撤销与清理回执

### 6.1 范围与数据形状

默认扫描当前用户、所选范围内已归档且最后活动超过 7／30／90 天的主会话。Topos 未确认有软删除实体，不假定或新增此状态。包括未归档旧任务默认关闭，开启前二次确认，安排时确认真实所选未归档条数；绝不将运行项纳入。

运行／queued／dispatching／未解决请求、查看／草稿／置顶、owner 保留或未知状态均排除。派生关系不擅自级联；首期只清理能证明独立且无保留依赖的主会话，发现父子依赖或无法证明时保留并说明原因，不把残留关联日志算作已释放。

以下是规格形状，不是已存在类型；ref 不接受任意文件路径，时间为 epoch 毫秒，大小为逻辑字节：

```ts
type HistoryRef = { workspaceId: string; sessionId: string };
type HistoryFilter = { days: 7 | 30 | 90; includeUnarchived: boolean; workspaceIds?: string[] };
type HistoryCandidate = {
  id: string;
  ref: HistoryRef;
  title?: string;
  workspaceName?: string;
  lastActivityAt: number;
  archived: boolean;
  bytes: number;
  fingerprint: string;
};
type HistorySnapshot = {
  scanId: string;
  revision: number;
  protocolMajor: number;
  filter: HistoryFilter;
  startedAt: number;
  finishedAt: number;
  candidates: HistoryCandidate[];
  excludedByReason: Record<string, number>;
  issues: Issue[];
  complete: boolean;
};
type CleanupPhase =
  | 'queued'
  | 'cancelled'
  | 'claimed'
  | 'validating'
  | 'backing-up'
  | 'preparing'
  | 'prepared'
  | 'committing'
  | 'committed'
  | 'disposing'
  | 'completed'
  | 'rolling-back'
  | 'failed'
  | 'recovery-required';
type CleanupPlan = {
  schemaVersion: 1;
  protocolMajor: number;
  planId: string;
  requestId: string;
  revision: number;
  createdAt: number;
  ownerId: string;
  scanId: string;
  filter: HistoryFilter;
  selected: HistoryCandidate[];
  selectionDigest: string;
  backup: { enabled: boolean; destination?: string };
  acknowledgements: { unarchived: boolean; noBackup: boolean };
  phase: CleanupPhase;
  journal: ItemJournal[];
};
```

Issue 含安全原因码、可显示原因和可执行动作种类，不把原始异常直接端给用户。ItemJournal 含 ref、原文件 manifest、文件大小／SHA-256、准备／移动／校验／提交状态，不记正文。权限和版本校验由宿主与存储适配器共同执行。

CleanupReceipt 含 planId、真实起止时间、status（completed／partial／cancelled／failed／recovery-required）、selected／deleted／skipped／failed 计数与逐项原因、beforeBytes／afterBytes／reclaimedBytes、backup（not-requested／verified／failed、真实位置）、originalHistoryRestored（true／false／unknown）、临时残留占用及用量影响范围。回执必须来自 durable commit／恢复事实，不从日志文案推断。

### 6.2 扫描、选择与安排状态机

1. idle→scanning→results／empty／partial／failed／cancelled。扫描只读：不 attach、不触发日志截断／修复、不写归档、不删除。使用只读解析与文件枚举端口，候选指纹包含文件集／hash／尾序号／归档及保护 revision。取消有检查点，旧 scanId 的迟到结果不得覆盖新操作。
2. 候选身份为 scanId＋candidateId，不用行索引／标题；分页绑定同一快照。改 days、范围、includeUnarchived 使选择失效；改备份选项重新计算确认摘要。部分失败可以展示可读项，但默认禁止安排，须重扫完整范围；空选择不安排。
3. results→confirming→scheduling→queued。服务端验证身份、协议、非空、候选属于快照、指纹及保留条件。客户端不得自行补 ref／路径。未归档确认与 noBackup 确认独立，绑定本次 selectionDigest；选择变化使两者失效。
4. pending 文档持久成功后才显示已安排。同用户最多一份 pending；重复 requestId 回同一 plan，其他请求冲突，不覆盖。queued 不允许新筛选条件暗改原计划，须先撤销。
5. queued→cancelled 与 queued→claimed 共享排他，只有一个赢家。先持久取消再移除执行指针；重复取消幂等，网络超时按 planId 重查。claimed 后不能返回撤销成功。清理页面关闭不代表撤销。
6. URL 的 cleanup／noBackup／dialog 只定位视图，不是成功或风险确认来源。刷新／返回／重连从宿主恢复计划；未安排状态不显示完成。

### 6.3 启动执行、备份及提交

正常时序：queued→claimed→validating→backing-up（可选）→preparing→prepared→committing→committed→disposing→completed。准备失败进入 rolling-back→failed；无法证明恢复完成则 recovery-required。

- S1 在 startDaemon 获得服务锁后、startDaemonPlugins／createDesktopHost／监听之前调用 S8 的 `runPendingStorageMaintenance(target, deps)`；先恢复旧 journal 再处理新计划，无插件也成立。Tauri 重启桥必须经忙碌检查排空并实际重启后台服务；仅重开壳或重载 webview 继续 queued。
- **D2 排他前提**：现有服务锁／HeldLocks／单次 append 锁不能独自保护全窗口。需覆盖所有读写者、存储实例及故障恢复窗口的本地维护租约、统一锁顺序与 epoch／缓存失效。CLI 活跃、旧写者不参与、无法锁定或不能证明安全时拒绝执行并保留原数据，不 force 接管。
- validating 再验实际文件、活动和保护；变化／忙碌／新保留项安全跳过，不换入别的候选。全部跳过不称已清理。未解决请求必须从持久状态核对，不能因刚启动内存表为空判空。
- 文件集由 layout＋平台 owner 清单解析，只处理所选会话事件分片、对应 spans／spill、平台归档／元数据。未知文件、插件私有文件、Blob、媒体、附件、工作区原文件、配置、凭据、其他主版本日志保留；不能分离完整恢复所需材料则不可清理。不直接调用递归 events.drop。
- **D4 备份提案**：默认开，仅本次所选允许清理的完整历史；缺省落在当前用户维护目录的 backups 子目录，可选本机其他目录。每计划独立目录＋manifest（schemaVersion、protocolMajor、owner、refs、文件相对名／大小／hash、时间），不覆盖旧备份、不复制凭据。临时复制完成并逐字节校验后才发布 verified 标记。不是整机／全库备份。
- 安排时估计、启动时重新按源卷／备份卷校验空间与权限；需求包括临时副本、备份和 journal。跨卷用复制校验，不能假定 rename；备份不能位于候选树内。空间未知不能报充足，实际 ENOSPC／权限变化也须在删除前阻止执行。
- JSONL 不 VACUUM、不重编号、不重写未选会话。持久化 intent 后，将允许文件隔离到同卷私有回滚区或等价本地事务，每次移动前后记录 journal 并校验；所有未跳过项准备成功才写全批 commit。准备失败恢复全部已移动项，保留内容 hash 不变。
- 关闭长期备份不关闭提交前临时回滚。commit 后清除回滚区才得到实际释放量；此后只可凭 verified 用户备份人工恢复，没有一键撤销。残留删除失败保留 journal／占用，显示 partial；下次只续清尾，不重复删除或扩大范围。
- 提交／回滚后用文件 hash 与只读事件序号连续性校验。原数据恢复不明时阻止受影响写入，保留全部材料并给真实可操作恢复路径，不能吞错正常开写。完成后回执反映实际结果；逻辑释放量与系统磁盘空闲量分开，备份／回滚占用单列，净释放为零也如实显示。

### 6.4 取消及崩溃恢复矩阵

| 中断点                            | 下次启动行为                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| 扫描／未确认表单                  | 原数据不变，丢弃临时扫描快照并允许重扫，不自动安排。                                 |
| 安排写入后／撤销写入后            | 认 durable phase；queued 可执行，cancelled 永不执行；不能靠 UI 消失判取消。          |
| claim／备份复制中                 | 不删除原历史；不发布半备份、不删旧 verified 备份；安全失败或恢复。                   |
| 首项／中间项移入回滚区、commit 前 | journal 与源／回滚 manifest 对账，恢复所有已移动文件；两份内容冲突即恢复受阻，不猜。 |
| commit 后、回滚残留删除前         | 不撤销已提交事实，续本计划清尾与计量，不扩大范围。                                   |
| 动作完成、回执落盘前              | 由 commit 与 manifest 幂等重建同 planId 回执，不再删一次。                           |
| 回滚失败／卷离线／未知版本        | 保留材料和 journal，阻止受影响写入，显示 recovery-required；不当普通缓存清理。       |

用户可取消扫描和 queued 安排；执行开始后关闭页面不取消事务。若未来要提供执行中取消，须单独定义可取消阶段和恢复协议，本期不承诺。

### 6.5 缓存管理（98／159／160）

`CacheSnapshot = {scanId, checkedAt, entries:[{id, ownerToken, scopeEpoch, categoryTitle, bytes?, rebuildable:true, inUse, fingerprint}], issues, complete}`。ownerToken 由宿主绑定 owner／代次，客户端不能指定插件／路径；没有固定图片／缩略图类别表。媒体、附件、下载原件、日志、凭据、备份、维护 journal 不因名字像 cache 就可删。

提供方在自己的公开作用域／dataDir 实现 usage→preview→clear，声明重建方式、当前引用／作业、并发保护。clear 仅接自己签发快照条目，重验 fingerprint／epoch／inUse；变化／在用／已不存在分别跳过，symlink 替换不得越界。不能用“历史已删所以无引用”推导附件可删；跨插件只经声明依赖与 peers，不能直查别人文件。

共享缓存不得直接归给当前用户：提供方须证明条目可由当前作用域清理，且不会影响其他用户的在用引用；不能证明时只返回共享／不可清理状态，不枚举其他用户内容。现有以 home 为根的缓存不因加一层 UI 就获得用户隔离，D3 的首个真实适配必须验证这一点。

98 类别选择、159 只读预览、160 确认共用一个快照和控制器。状态 previewing→ready／empty／partial／error→confirming→clearing→completed／partial／failed／cancelled。确认前取消无变化；清理中取消只停止未开始条目，不恢复已删缓存，回执反映已执行项。owner 停用／升级／作用域失效使 token 失效，其他 owner 可独立继续；崩溃后重新预览，不凭旧 ids 盲删。

已有渲染缓存自动回收只证明可重建机制，需所属插件适配公开贡献、补在用引用与并发保护；平台不得 import 该共享库或枚举其目录。无提供方显示真实空态，不报已释放 0 B 冒充执行。外部缓存／备份服务未连接时只显示未连接，不请求服务或伪造结果。

### 6.6 行为验收

- C14-1：真实临时数据树扫描前后原文件 hash／mtime 不变；取消、坏 JSONL、半行、缺首片、权限失败、分页及条件变化不触发修复／append／drop。
- C14-2：运行、审批、队列、派发、草稿、查看、置顶、owner 保留、未知和派生关联分别排除；盘上投影 idle 而请求未解决也排除。
- C14-3：同标题不同工作区和分页重排仍操作正确 ref；伪造 id／跨用户 ref／旧 scanId／篡改指纹或摘要拒绝；空选择／部分扫描不安排。
- C14-4：noBackup、未归档两类确认各自缺失时拒绝；改选择重新确认；两条路径均经真实 RPC。
- C14-5：空间不足（两个卷分别测）、权限变更、备份卷消失、hash 不匹配、候选树内目的地、同名备份均不破坏原历史；备份可逐字节恢复所选完整历史。
- C14-6：重复安排只一份；cancel／claim 竞争只有一赢家；伪造 done URL 不成功；只重启壳不执行，真正重启后台服务才 claim。
- C14-7：安排后新输入／恢复／归属变化／新保护使相应项跳过；不得补选；活跃 CLI／存储实例占用时不执行。
- C14-8：逐个 journal 写入／移动／commit／回执前后注入崩溃，恢复两次幂等；commit 前全回滚，commit 后只清尾，未选会话不变。
- C14-9：原文件、Blob、媒体、附件、配置、插件私有数据、其他用户／主版本数据字节不变；关联未知保留；释放量不含它们。
- C14-10：状态、计数守恒、真实空间、备份存在性及 originalHistoryRestored 准确；残留不算已释放，错误有可执行下一步。
- C14-11：两个中性缓存提供方分别变化／在用／失效／失败，不跨 owner；伪造路径／旧代 token／symlink 越界拒绝。
- C14-12：缓存删除后由 owner 重建，原件不变；中断回执吻合实际、重扫可继续；无提供方无假容量或成功。
- C14-13：S9 收变更后重读，只减少已清理日志对应历史，不修改其独立持久用量事实；最终政策 D5 裁决。

核心逻辑执行手工变异：移除写前保护检查、noBackup 确认或 commit 前恢复之一，相关用例必须失败，记录失败数并逐字节还原。测试断言行为／身份／持久事实，不断言文案／颜色；真实组合根 BDD 覆盖重启与恢复，不能用私有 helper 调用冒充 Wire。

## 7. 界面与真机验收

- 亮暗、580px 窄窗、长路径／标题、空／少／大量条目均可用；目录可辨尾部、候选保留工作区身份、主操作可达，不让整页横向滚动。分页说明真实总量，不用折叠藏进行状态。
- 摘要先给范围／完成／跳过／失败，再给逐项证据；成功行不重复标记；状态单一来源且不只靠颜色。同份清理记录同时只出现一次。
- Tab 覆盖选择／确认／撤销，Enter 不绕过风险确认；Esc 只关最上层浮层、还焦点，底层 inert；取消扫描显式操作，关页面不取消计划。进度有可访问状态，未知分母不伪百分比。
- 颜色、间距、圆角、减少动态效果／透明均依赖 S1a；静态形状代替运动，不仅设 0ms；背景仅合成一次，浮层保持可读。
- 产品措辞只用任务历史／工作区／备份／归档／缓存等正式词汇，不暴露 UUID／owner token／内部方法／原始异常。错误说明事件、原因与真实下一步。
- 真机：macOS／Windows 目录取消、权限、卷卸载、跨卷备份、文件占用、后台服务实际重启／忙碌检查、多窗口草稿、Windows rename 与锁释放、亮暗／减少透明。浏览器截图不替代这些证据。

## 8. 实现计划（本阶段不执行）

路径均相对 packages，新增名为规划名；测试镜像 src、同包 `@/` 导入，每文件≤500有效行。共享修改先交 owner，不以只改几行规避归属。以下每组均完成 Red→Green→Refactor→Wire 后再扩展。

| 顺序 | 有序任务及验收                                                                                        | 拟改／新增文件                                                                                                                                                                                                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 冻结 D1–D5、S1a 接口；补图稿外状态事前设计；分配公共端口                                              | 本 spec；后续经指挥授权补 change 设计附件。共享协议由指挥串行分配。                                                                                                                                                                                                                                                                    |
| 2    | Red 目录隔离／取消／计量→Green 偏好与只读服务→Refactor 路径及 revision→Wire 28／147／148、S2 创建导出 | 新 Host `src/storage-{types,preferences,directories,usage,rpc}.ts`、镜像 `test/storage-*.test.ts`；新 App `features/storage/{data/storage-port.ts,data/storage-parse.ts,model/storage-state.ts,ui/StorageCenter.tsx,ui/StorageDirectoriesSection.tsx,ui/StorageDirectoryDialog.tsx,index.ts}` 及局部 CSS；S2 改真实消费文件，S1 注册。 |
| 3    | Red 活动／保护／失效／恢复→Green 标记与政策→Refactor 判据单源→Wire 146／149、保护快照及恢复           | 新 Host `storage-session-facts.ts`、`auto-archive-{policy,service,journal}.ts` 与镜像测试；改 S8 的 `archived-sessions.ts`、`archived-tasks.ts`；新 App `ui/{AutoActionsCenter,ArchivePolicySection}.tsx`；S2／S6 提供各自接口。                                                                                                       |
| 4    | Red 跨进程竞争／只读不修复／恢复→Green 存储端口→Refactor 锁与快照模块→Wire 全写者及组合根             | **D2 单独分配**：拟新 core `store/{maintenance-types.ts,local/history-maintenance.ts,local/maintenance-lease.ts}` 与镜像测试、公开导出；可能改 `store/local/{event-store,doc-store}.ts`、`composition/workspace.ts` 的参与和缓存失效；CLI 由 owner 接线。                                                                              |
| 5    | Red 取消／分页／陈旧快照／确认→Green 扫描、安排撤销→Refactor 摘要单源→Wire 150–156                    | 新 Host `storage-history-{scan,snapshot,plan,params}.ts`、`storage-cleanup-journal.ts` 与测试；新 App `model/history-cleanup.ts`、`ui/{HistoryMaintenanceSection,HistoryScanPanel,HistoryCandidateList,HistoryCleanupDialog,BackupDirectoryDialog,PendingCleanupPanel}.tsx` 与 CSS。                                                   |
| 6    | Red 备份／阶段故障／回执→Green 启动执行恢复→Refactor 分解阶段→Wire 真重启、157／158                   | 新 Host `storage-cleanup-{backup,execute,recovery,receipt,startup}.ts` 与测试；新 App `ui/{CleanupReceiptPanel,CleanupReceiptDialog}.tsx`；S1 改 main／control／壳登记，S8 只导出服务。                                                                                                                                                |
| 7    | Red owner／epoch／引用／部分失败→Green 缓存服务→Refactor 单一控制器→Wire 98／159／160 与真实提供方    | 新 Host `storage-cache-{providers,service}.ts` 与测试；新 App `model/cache-cleanup.ts`、`ui/{CachePreviewDialog,CacheCleanupDialog}.tsx`；D3 后协议 owner 与各插件 owner 接入，S8 不侵入其内部。                                                                                                                                       |
| 8    | Wire 真实宿主安排／取消／重启／恢复、目录及归档；手工变异、真机、回执                                 | 指挥分配 `e2e/features/storage-maintenance.feature` 及必要步骤文件、core-modules.json 影响映射；实现完成后另写 `slices/s8.md`，本阶段不写。                                                                                                                                                                                            |

### 8.1 明确不碰

- S1 的 App shell／routing／共享组合、AppSettings／WorkspaceRoutes／settings-nav／app-state、全局 theme／token、topos-ui shared；Host control.ts／main.ts、壳 lib.rs 的注册。只提交接口与接线建议给 owner。
- S2 conversation／workspaces／onboarding、任务导入导出／新建链；S6 计划任务／日历／定义／渠道；S7 desktop-config.ts、通用偏好桥及外观安全；S9 用量／诊断／关于。
- 公共 core／插件契约、CLI、缓存 owner 包在 D2／D3 分工前不改；设计包、Cindy、lockfile、依赖和 Git 元数据不改。本阶段实际允许写入只有本文件。

### 8.2 后续验证计划与本阶段证据

实现后仅运行受影响测试，例如 `pnpm --filter @topos/host test -- test/storage-preferences.test.ts test/storage-history-scan.test.ts test/storage-history-plan.test.ts test/storage-cleanup-recovery.test.ts test/auto-archive-service.test.ts test/storage-cache-service.test.ts`，并保留受影响的 archived-* 用例。App 只选 storage 解析／状态行为测试；新用例名称为计划，不代表已有。再跑实际受影响包 typecheck／lint；D2／D3 改到 core 或提供方包时只加其对应测试。BDD 按影响映射选本流程，汇聚时机由指挥安排，不跑全仓。

本阶段已只读核对规则、Topos／Cindy 源码、42 张图及原型交互。此前缺依赖曾阻止落盘；指挥补装后本次 Sumi task、指定路径 context 均退出 0；工具提示读取回执因共享状态目录权限未记录，不把它说成完整治理回执。按用户明确边界不运行 boundary confirm、run check、测试或构建。落盘后仅进行文档回读、场景／章节／来源路径与 Git 单文件范围核对，不宣称产品能力或测试通过。

## 9. 待指挥裁决

1. **D1：对话目录如何对应工作区？** 推荐未显式指定既有工作区的新任务由 S2 明确创建使用偏好位置的独立工作区，既有工作区中新会话沿用 root，并写清例外；备选改称新工作区默认位置，须接受 147／148 能力偏离。禁止改旧 root 或仅保存不消费。请指定 S2 新建／导出接线 owner。
2. **D2：全写者维护端口及归属。** 推荐指挥串行分配 core 本地维护端口、跨进程租约、缓存失效及 CLI 接线，S8 协调政策／事务，不加依赖。未交付前只读扫描可做，安排／删除不可用，不能以 purge 替代；现有手动永久删除推荐参与同一排他但保留原 UX。
3. **D3：缓存与保留原因贡献协议归属。** 推荐中性、带 scope epoch 的公开贡献，S1 注册、协议 owner 串行实现；占用展示与清理均消费，提供方自己维护数据。首个真实渲染缓存适配请指派 owner；旧 storage 声明不赋删除权限，未接入内容按未知／不可清理。
4. **D4：备份范围与恢复边界。** 推荐每次只备份所选完整历史，改称所选任务历史备份，独立 manifest＋SHA-256，完成后给位置和人工恢复说明，不做恢复按钮／整机备份。全用户备份会改变空间／耗时／影响面，须另定。无备份不关闭提交前回滚；本轮不自动删除长期备份。
5. **D5：清理后的用量与回执保留。** 推荐沿用基于日志的统计，清理减少对应历史、确认页说明并通知 S9 重读，不增加隐藏累计数据库，不删 S9 独立事实。归档／清理回执留在当前用户文档，首期不随缓存清理或静默过期。若要求用量永续，由 S9 定义独立事实来源与删除语义。

## R26a-S1 · 存储占用终态与布局（v1，2026-11-29，事前初稿）

![R26a-S1](../../assets/r26a/storage-draft.png)

设计源与状态映射见 [design](../../design.md#r26a--存储空间终态与卡片布局2026-11-29)。进入页面计量一次；相同连接的宿主更新不重复触发；失败与 5 秒超时释放等待并允许重试。总量与标题同基线同字号，刷新按钮固定文字、只旋转图标；成功按已有三分类显示占用，管理入口复用现有确认能力。亮暗、窄窗、壁纸、键盘与减少动态逐项验证，原生证据单列。
