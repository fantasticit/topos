# S9 第二阶段 A 实施回执

日期：2026-11-26。范围：C15、C16、C18、C22 的宿主能力、公开契约和定向验证。没有修改产品界面、依赖、lockfile，没有提交或推送。

## 已实施及真实入口

- **C18**：`run.model.source` 可选来源身份快照，真实 `run-driver → AgentConfig → recordRunModel` 接线；协议次版本由2增至3，汇聚时与S6增量合并一次。旧日志不从当前档案反推来源。用量从当前用户保留的日志重建，四项token、请求次数、缓存率、IANA自然日、完整筛选聚合、固定快照分页和全量CSV共用同一结果。分叉种子排除，重复结算不双计；重开相同运行标识时不错误归因，坏数值、缺结算/日期/来源/质量均显式报告。派生运行计入总量，父任务归属暂不猜测。
- **C15**：既有diagnostic贡献增加显式离线安全收集，旧probe不自动进入报告。选择为空不等于全选；闭集原因码和六类非负数值白名单，报告不包含会话正文、凭据、路径或原始异常。选定运行使用新增的存储有界读取；单来源8 MiB、总量24 MiB按配额保守分配，4000条、最终JSON8 MiB。快照绑定宿主/连接，10分钟、每类最多20份，固定字节与SHA-256，贡献换代要求重预览。导出排他发布、不覆盖同名，关闭预览可中止发布前导出，重复确认复用回执。日志策略按用户持久化；调试仅保留本用户最近100条结构化操作，不改变全局stderr等级。崩溃准备默认关闭，缺观测桥拒绝启用；最小异常标记读写已提供。后台日志位置复用写入方唯一路径函数，保留原5 MiB×两段及单行越界事实。
- **C16**：宿主/脚本运行环境版本取实际值，插件版本取真实清单，组件与许可通过中性贡献汇总，坏贡献隔离；缺应用版本/发行许可桥明确缺席。本地制品通过原生令牌解析后只读检查普通文件、体量和SHA-256，检查期间变动拒绝；不执行制品。真实性、兼容性、安装器缺席时始终阻断，只保存可撤销准备意图，重启丢失候选能力令牌后要求重验，不自动安装或重启。
- **C22**：远程、共享、上传及统计上报固定未连接/关闭，没有设备、共享链接或诊断编号。来源与任务草稿按当前用户原子修订，冲突、损坏文档、未知字段和失效引用拒绝或报告。共享只读，结果引用校验owner未合入时非空集合拒绝。读草稿不触发网络、监听或任务执行。

所有端口经 `packages/topos-host/src/s9-rpc.ts::S9_METHODS` 接入既有 `dispatchControl`。公共文件仅增加控制面import/spread和公共API转出；不另建注册框架。`main.ts` 保留 `daemonLogPath` 原导出，实际实现移到 `health/log.ts`，位置查询与写入共用。

## 公共接口与消费适配点

以下宿主装配接口均从 **`@topos/host`** 根入口导入，实现在 `packages/topos-host/src/s9-api.ts` 转出的专责模块；插件不得因此依赖宿主包。

| 接口                         | 签名与约定                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 来源快照（S9 owner，S3消费） | `modelSourceFor(docs: DocStore, channelId: string): Promise<RunModelEvent['source']>`；`modelRecordConfigFor(docs, profile: {id; channelId; remoteModelId})` 返回 `{modelName, modelProfileId, modelSource?}`。实现 `src/model-source-snapshot.ts`。core 的 `AgentConfig.modelSource?` / `RunModelEvent.source?` 均为 `{sourceKey: string; sourceTitle: string}`。 |
| 有界事件读取（S9新增）       | 从 `@topos/core` 导入 `EventStore<T>`：可选 `readBounded(stream, {maxBytes: number, signal?: AbortSignal}): AsyncIterable<StoredRecord<T>>`。本机实现为索引校验和交付各预留一半配额，在读取分片载荷前检查大小；不修复源文件，超限为 `READ_LIMIT_EXCEEDED`。其他后端缺席时诊断报告缺项，不退回无界读取。                                                            |
| 原生保存桥                   | `installLocalExportDestinationAccess(host, {resolve(token, kind: 'usage' \| 'diagnostics', owner): Promise<string>})`。必须由可信选择器校验令牌、连接和目标授权；只接绝对路径，RPC不收任意目标路径。桥缺席返回不可用，保留预览。                                                                                                                                   |
| S2标题消费口                 | `installUsageMetadataAccess(host, {title(workspaceId, sessionId): Promise<string \| undefined>})`。只消费S2单一标题reader；缺席不自行重做标题优先级。S2首版导入为消息快照、不恢复旧runId，故不重记导入消耗；原样运行导入若另扩展仍须来源边界。                                                                                                                     |
| 原生关于/许可桥              | `installAboutAccess(host, {applicationVersion(): Promise<string>; licenses(): Promise<readonly PluginLicenseEntry[]>})`。发行owner必须只交付实际随包且校验过路径、来源和体量的许可。                                                                                                                                                                               |
| 日志与异常桥                 | `installDiagnosticLogAccess(host, {crashObservationAvailable: boolean; locations(): Promise<readonly {key; path: string \| null; available; rotation}[]>})`；`recordCrashPreparation(host, reasonCode: 'host-exited-abnormally' \| 'startup-failed')` 仅由可信原生异常观测调用，普通连接断开不可调用。                                                             |
| 制品选择桥                   | `installLocalUpdateAccess(host, {resolve(fileToken, owner): Promise<string>})`；令牌解析与授权归原生owner，RPC不收路径。                                                                                                                                                                                                                                           |
| S7忙碌消费口                 | `installUpdateReadinessAccess(host, {blockers(): Promise<readonly string[]>})`，仅适配S7统一查询；缺席/失败增加阻断，不自行实现忙碌判据。本轮没有安装交接，因此也不自建运行互斥门闩。                                                                                                                                                                              |

插件公开接口从 **`@topos/plugin-node-api`** 导入：`PluginSafeDiagnosticContribution`、`PluginDiagnosticCollectionContext`、`PluginSafeDiagnosticEntry`、`PluginComponentVersion`、`PluginLicenseEntry`，定义在 `src/safe-diagnostics.ts`。扩展旧 `PluginDiagnosticContribution`，保留原probe签名。安全贡献声明 `offline: true`，可选 `title`、`collect(context)`、`components(context)`、`licenses(context)`。context由宿主给定当前 `userId`、可选工作区/run、`signal`、本次 `maxReadBytes`；实现必须核对作用域、遵守配额，不读正文/凭据，不触发网络、自检或写入。

安全entry原因码闭集为 `summary/unavailable/run-settled/run-unsettled`；fields仅 `count/durationMs/inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens`。runtime 从 **`@topos/plugin-runtime`** 导出 `collectSafeDiagnostics(registry, context, selectedKeys?)`、`collectComponentVersions(registry, context)`、`collectLicenseEntries(registry, context)`；同一registry代际前后校验，单贡献5秒截止，取消不依赖贡献Promise兑现，超时信号向贡献传播。源码 `src/safe-diagnostics.ts`。

RPC清单（参数中的userId、任意路径及未知字段不接受）：

- `usage.query`、`usage.export({snapshotId,destinationToken})`。
- `diagnostics.sources/prepare/export/discard`；export收 `{snapshotId,sha256,destinationToken}`。报告里的选择范围改为数量/是否含运行，来源改报告内别名，避免携带原始身份；这比原spec的selection回显更保守。
- `diagnostics.log-policy.read/update`、`diagnostics.log-locations`、`diagnostics.crash-preparation.read/clear`。
- `about.read/components/licenses`、`local-update.inspect({fileToken})`、`update-preparation.read/schedule/cancel`。
- `external.availability.read`、`external.drafts.read`、`external.drafts.remote.save`、`external.drafts.task.save/remove`。来源范围清空通过空选择保存；任务删除只删本机草稿。

持久化均为 `DocStore + userDocKey`，以 `runExclusive` 原子读改写，不支持互斥的后端拒绝写入。新增平台文件键：`desktop-diagnostics-policy.json`、`desktop-diagnostics-events.json`、`desktop-diagnostics-pending.json`、`desktop-update-preparation.json`、`desktop-remote-draft.json`、`desktop-share-drafts.json`；JSON schemaVersion=1。无独立用量账本，无上传队列，不占插件dataDir目录名。诊断/用量预览只在内存，用户选定的导出文件不归缓存清理。

## 验证证据

Red阶段：来源快照用例先因持久事件缺source失败1条；有界冷日志读取先因没有readBounded而失败1条。其余新模块先出现缺模块的Red（没有执行行为断言），随后补实现、真实控制面/运行接线与失败行为验证，不把缺模块计作行为通过。

已执行的定向命令与结果（最终复核结果以本节及最终消息为准）：

```sh
pnpm --filter @topos/core exec vitest run test/composition/model-source-record.test.ts test/composition/run-model-record.test.ts test/protocol/version.test.ts test/protocol/codec.test.ts
# 4个文件，42条通过
pnpm --filter @topos/core exec vitest run test/store/event-store-bounded.test.ts test/store/event-store-incremental.test.ts test/store/event-store.test.ts test/store/event-store-recovery.test.ts test/store/persistence-boundary.test.ts
# 5个文件，49条通过
pnpm --filter @topos/plugin-runtime exec vitest run test/safe-diagnostics.test.ts test/agent-contributions.test.ts test/contribution-generation-snapshot.test.ts
# 3个文件，61条通过
pnpm --filter @topos/host exec vitest run test/s9-rpc.test.ts test/usage test/diagnostics/snapshot.test.ts test/diagnostics/log-policy.test.ts test/about/components.test.ts test/update-preparation.test.ts test/external-drafts.test.ts test/local-export.test.ts test/health/log.test.ts
# 最后整组11个文件，31条通过；含真实宿主运行与超限源降级
```

四个改动包 `@topos/core`、`@topos/host`、`@topos/plugin-node-api`、`@topos/plugin-runtime` 均执行包级 `typecheck` 与 `lint`，已通过；有界读取补齐后已重跑core/host typecheck及四包lint。依赖缺dist时执行 `pnpm --filter @topos/plugin-node-api... build`、`pnpm --filter @topos/host^... build`，并在契约变动后重建core/node-api/runtime；这些是工作区依赖构建，不是全仓测试。

最初误用 `pnpm --filter @topos/host test -- <文件>`，Vitest没有按文件筛选，意外启动宿主整包测试，发现后中止；不能作为通过证据。夹具端口探针失败经直接 `listen(0,'127.0.0.1')` 确认为沙箱EPERM；未修改产品锁或既有夹具。本片测试直接构造真实宿主/真实临时存储，不启动守护进程；模型传输仅在公开边界替换。后续全部用 `exec vitest run <范围>`，不运行全仓测试。

最终定向用例共183条通过：core 91条、runtime 61条、host 31条。四包分别执行 `pnpm --filter @topos/core typecheck/lint`、`pnpm --filter @topos/host typecheck/lint`、`pnpm --filter @topos/plugin-node-api typecheck/lint`、`pnpm --filter @topos/plugin-runtime typecheck/lint`（每个脚本分别运行，不是将斜杠作为命令参数），均退出0。

变异：将 `usage/records.ts` 的分叉 `seedEnd` 临时改为0，定向3条中1条失败（复制种子被重复计量），随后恢复并重跑整组31条通过。最后一次变异前后 `cmp`退出0，SHA-256均 `6dac522675bf22020cdd87e4761e33d8f0f3f6f4e16e158d27504c968f6abc6e`。

已正常确认用户指定design边界并按真实会话身份补齐context；未改守卫或手工改Sumi状态。新增有界读取后delta检查通过：`check#r20261127001618385-a85214`。最终文档更新后再次运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --session 01a21867-e833-72f1-b7c2-c9e56debabdf`，其最终结果在交付消息中报告，不以旧检查代替。

## 留待界面阶段与未完成项

- **全部18个界面场景待S1a后实施/验收**：29、30、99、110、111、139、140、144、145、161、162、163、164、165、166、167、168、170。当前不声明任何场景已完成亮暗/窄窗或真机验收。
- S1原生适配尚未接入：文件选择/目标授权、应用版本、随包许可资源与打包登记、系统壳日志位置、可靠异常观测。未接时保留真实不可用状态；不提供任意路径RPC，不伪造版本或许可。
- S2标题reader、S7统一忙碌查询及S8缓存/保留原因贡献尚未合入，已隔离最小消费口；标题可缺席、更新始终阻断。S6新终态/恢复游标尚未消费，运行诊断暂取实际持久结算事实。
- 最近错误的可信安全投影没有现成贡献；请求时报告unavailable，不导出全局stderr正文。首个插件安全适配与注册尚未落地：既有专属原始导出不是安全贡献，未移植其原始records；插件业务/manifest归S6，本片未抢改。后续由其owner使用上述公开契约注册。
- 没有可信验证器或安装器，不存在ready/eligible/安装成功分支；只读检查与可撤销、未生效的准备意图是本轮裁定范围。
- 真机待验证：macOS/Windows保存取消、冲突/拒写、硬链接发布支持、打开日志位置、真实应用版本与许可资源、异常退出交接；18场景亮暗/窄窗、键盘、减少动态效果与减少透明。未运行桌面构建或真机验收。

指挥无需新增产品口径裁决；需在汇聚时接入上述唯一owner接口、合并协议次版本，并由S6确认首个安全贡献注册的接线时点。若要求不受清理影响的永久用量账本或实际安装，仍属另行裁决范围。
