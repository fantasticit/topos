# Q6 本机目录、模型、维护与第三方导入

状态：功能设计与 UX 初稿，待指挥审阅；未实现。日期：2026-11-26（工作区日期）。

## 支持范围与设计依据

覆盖 18 个差距单元：G17 本机包、G22–G25、G29、G32、G34、G38、G40 本机、G58、G61–G65 本机、G69、G70。G28 订阅多账号与额度明确排除。在线目录、发布、远端管理、跨机迁移、遥测与诊断上传保持未连接，不创建虚构设备、版本、下载量、编号或结果。第二阶段 U2 覆盖第一阶段只导入 Topos 文件的限制，但仍保留原入口。

读者是要迁入既有资料、管理扩展和维护当前电脑的桌面用户；界面模式为 Operate。以任务结果、当前作用域和可恢复操作为中心。Cindy 是机制与布局参照，不承诺兼容其 SDK、包或原生续做协议。

证据根：`C/` = `/tmp/topos-cindy-ux-reference/apps/desktop/src/`，`R/` = `C/renderer/`，`M/` = `C/main/`；参考基线 `d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc`（沿用调研记录，未重新联网核验）。Topos 路径相对仓库根。截图映射与 v6 场景见 [UX 索引](ux/index.md)。所有 HTML 是事前初稿，不是已确认设计或产品验收截图。

本规格遵循 `design.md` 第二阶段裁决、R0 中性主题与 `packages/topos-app/DESIGN.md`。本轮只写本目录；实施回执置于本文末尾，覆盖共用要求中写 `slices/` 的位置。按本轮指令不跑测试、构建或可能启动它们的 `sumi run check`；后续实现仍须履行门禁。

## 共享契约与不变量

下列均为**拟新增契约**，不是现有可调用接口。实际注册名在实现前由 owner 冻结；复用既有接口的地方逐节注明。

- 平台只拥有领域无关的资源、安装事务、传输和任务种子发布；具体工具名称、路径、格式映射属于 `distribution/` 或适配插件。app 显示响应提供的名称，不复制工具映射。伙伴、技能、记忆、主题与外部引擎知识不进入平台包。
- 主体采用 `{userId, workspaceId?, generation}`；目标只能来自宿主已授权对象。用户切换、工作区删除或代次变化立即阻断旧响应和提交；会话、运行引用只向上。路径不作为 RPC 授权凭证。
- `Inspection = {inspectionId, ownerGeneration, target, digest, bytes, expiresAt, revision, issues[], permissionDelta[], dependencyDelta[]}`。宿主保存路径与凭据，界面只收不透明令牌、显示标签与脱敏摘要。提交需检查令牌、来源摘要、目标代次、安装账本修订；过期或变化必须重新预览。
- `Operation = {operationId, requestId, revision, phase, completed, total?, items[], blockers[], updatedAt}`；`ItemOutcome = {key, state, reasonCode?, recoveryAction?, targetRef?}`。`requestId` 绑定目标、选择集与摘要；同请求幂等，重复请求不重复安装或发布。
- 可取消阶段：检查、读取、下载、暂存；取消先停止新工作并清暂存，已提交项保留。原子提交点不可强行中断，返回实际结果。离页不取消后台作业，回页读取同一 operation；跨重启依据日志恢复，不用计时器猜完成。
- 持久事实用原子 DocStore 文档、内容寻址 BlobStore、追加会话事件；插件使用自己的公开存储命名空间。平台不读插件私有目录；适配器不读平台布局、不直接调用宿主私有函数。
- `SourceAdapter` 提案：`describe() -> {adapterId, label, formats, schemaRange, capabilities, availability}`；`scan(grant, signal)` 返回有界候选；`read(candidate, snapshot, signal)` 返回标准中间表示。可执行适配器放插件；声明式格式放发行清单，禁止从远端下载即执行扫描器。
- `TaskSeedPublisher` 提案：宿主提供中性 `inspectSeed/commitSeed/status/cancel` 控制端口，Q1 负责发布与索引失效。适配器通过公开贡献调用，不能 import `topos-host/src/task-seed.ts`。现有 `publishTaskSeed` 是宿主内部函数，尚非插件公共 API。
- 包族各自解析：平台插件包、技能快照、伙伴包、外部引擎扩展包互不混用。仅共享有界文件读取、摘要、暂存和操作回执，不造统一领域包解释器。
- 本机文件默认不联网、不执行 CLI、不运行导入脚本、不采用 OAuth 会话。工具调用、思考、审批等第三方记录导入为只读证据，不伪装成可执行或未决工具事件。所有进入新模型请求的内容先写入 Topos 会话日志。

### 接口 owner 与跨组约定

| 契约                 | owner / 消费方                     | 拟定输入输出与前置条件                                                                                                                                    |
| -------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 包检查与安装生命周期 | Q6 宿主、plugin-runtime / app、CLI | `inspect(fileToken,target,action)`、`commit(inspectionId,digest,revision,requestId)`、`status/cancel`；结果为 Operation；复用现有安装恢复，不新建第二账本 |
| 历史标准化与种子发布 | Q6 适配、Q1 宿主发布 / Q2 索引     | `NormalizedHistory{title?,messages[],evidence[],attachments[],provenance}`；发布后仅一次目录事件与索引失效，不迁移运行授权                                |
| 伙伴包导入           | Q3 owner / Q6 来源适配             | `inspectSnapshot/cloneSnapshot` 经声明依赖与 peers；返回新定义身份及独立实例，不携带原主任务身份                                                          |
| 技能来源快照         | 既有技能 owner / Q3                | 固定 `sourceId,digest,version,scope,cloneId`；沿用 S6 定义端快照契约，不恢复双向依赖                                                                      |
| 安全重启与维护窗口   | Q5 / Q6 更新、清理与卸载           | `readiness -> {revision,blockers}`，`acquire -> leaseToken`，提交前复验；忙碌、未保存与导入暂存均为 blocker；缺契约禁用执行                               |
| 本地资源传输         | 通用宿主能力 / 主题与模型 owner    | `begin/append/finish/abort`，按主体和代次绑定，块序号、长度与整体摘要校验，控制帧上限保持 32 MiB                                                          |
| 外部服务             | Q7 / Q6 界面                       | `availability:{state:'not-connected',reason}`；无服务时不创建远程操作、统计同意或上传队列                                                                 |

## G17 本机伙伴包

**价值、机制与归属。** 将完整角色资料迁为可独立使用的伙伴。Cindy `M/bot-import/nativePackage.ts` 是随包白名单目录，按 canonical JSON 和文件摘要校验，并非任意压缩包入口；`M/bot-import/{types,verification,host}.ts` 编排预览。本设计由 Q3 伙伴插件拥有包解释与实例创建，Q6 只提供本机来源适配。不得搬其角色资产。

**数据、持久化、作用域。** `CompanionPackage{schemaVersion,definition,skillSnapshots[],knowledge[],routines[],files[{relativePath,digest,bytes}],license,provenance}`；包不得包含凭据、执行授权或已激活日程。Q3 自己的用户级文档保存新定义、实例和来源摘要；选择工作区仅绑定新实例可用范围。技能与例行任务各经声明的 peers，默认不启用日程。

**入口、状态与恢复。** 伙伴集合 → 导入本机包 → 文件检查 → 内容/依赖/许可预览 → 创建独立副本 → 结果。状态 `empty→inspecting→review→staging→committed|partial|failed|cancelled`。失败逐项说明；关键定义失败不发布实例；可选资料失败保留重试清单。缺 Q3 契约时保留包预览，创建不可用；缺技能 owner 时不静默丢失所选快照。

**验收与任务文件。** 包篡改、越界附件拒收；同名分配新身份；取消无可见半成品；创建不自动发送消息或启用任务；缺依赖显示具体受影响项。拟改 `packages/topos-plugin-companion/src/node/package-import.ts`、`src/surface/CompanionPackageImport.tsx`（包名须由 Q3 冻结），Q6 来源适配文件及镜像测试；不在平台增加伙伴分支。UX：`companion-import.html`。

## G22 本机插件目录与发布草稿

**价值、机制与归属。** 从可信本机目录发现可安装包，保存可核对的发布材料。Cindy `M/plugin-market/{service,install}.ts`、`sources/{discover,preflight}.ts`、`M/plugin-publisher/{host,orchestrator}.ts` 分别发现、检查和上传；Topos 本轮不复刻上传服务。宿主维护通用目录与草稿，发行层声明本机目录内容和许可。

**数据、作用域与持久化。** `LocalCatalog{schemaVersion,sourceId,revision,entries[{packageId,version,digest,relativePackage,license,platforms}]}`；不接受目录指向任意远端脚本。索引与安装账本按当前用户持久化，发布草稿复用 `plugin.publish-drafts.*`，检验摘要失效即退回未检查。工作区筛选不改变实际安装根。

**入口、状态与恢复。** 插件 → 本机目录，搜索/来源/排序共一条工具栏；添加本机来源需原生授权；发布入口显示“发布草稿”，服务状态“未连接”。`unconfigured→checking→ready|empty|failed`；取消不保存来源；移除来源不卸载已安装包；失败保留旧缓存但标为过期且禁止据旧摘要安装。无目录即空态，不显示推荐或下载量。

**验收与任务文件。** 离线读取真实目录；来源换链接或摘要变化使预览失效；保存草稿不产生发布记录；删除来源不影响包。拟改 `packages/topos-host/src/plugin-management-drafts.ts`，新增 `plugin-local-catalog.ts`；`packages/topos-app/src/features/capabilities/ui/LocalPluginCatalog.tsx`；发行目录 JSON 与镜像测试。安装统一交 G23。UX：`plugin-catalog.html`。

## G23 便携包安装、升级、卸载与恢复

**价值、机制与归属。** 管理扩展完整生命周期。Cindy `M/installedGhostManifest.ts` 读取原始清单摘要，`M/plugin-market/install.ts` 将确认绑定同一个临时包并重验路径；`R/features/plugin/UpdateAllDialog.tsx` 聚合更新。本设计扩展既有 plugin-runtime 安装服务与宿主 RPC，不承诺接受 `.cindy`。

**数据、持久化与作用域。** `PortablePlugin{formatMajor,manifest,files[{path,bytes,digest}],platform,arch,signature?}`；检查结果包含权限增量、依赖图、版本与 ABI。`InstallationTransaction{action:'install'|'upgrade'|'uninstall'|'restore',beforeDigest,afterDigest,backupRef,phase}` 进入现有用户级账本，CLI 与桌面共用恢复。内置包不可卸载；工作区启用配置不等于用户级安装。

**入口、状态与失败。** 插件 → 添加本地包/详情 → 升级或卸载 → 影响预览 → 确认。`selected→inspecting→review→waiting-idle→staging→committing→completed|rolled-back|recovery-required`；检查/暂存可取消，commit 不可取消。升级新增权限必须再次确认；卸载默认保留用户数据，反向依赖或运行占用阻断。原子替换失败恢复旧包；恢复失败进入只读状态，禁止加载半包。无可信归档读取器保留目录安装，不通过 shell 解压兜底。

**验收与任务文件。** 压缩炸弹、链接、路径穿越、重复路径、ABI 不符拒收；源变化拒绝旧确认；同请求不重复；断电恢复旧包或新包之一；CLI 先恢复再发现；卸载不删插件数据。拟改 `packages/topos-plugin-runtime/src/` 现有安装模块，新增 `portable-package.ts`、`installation-lifecycle.ts`；`packages/topos-host/src/plugin-install-rpc.ts`、CLI 启动恢复入口、app 安装预览与镜像测试。包容器见待裁决 Q6-1。UX：`package-review.html`。

## G24 本机设备与作用域选择

**价值、机制与归属。** 让用户明确当前操作落在哪里。Cindy `R/features/plugin/{PluginScopePicker,PluginDevicePicker}.tsx` 使用所选 owner 的项目身份，`M/skillhub/remoteManagementHost.ts` 转发远端操作。本轮仅宿主通用目标选择，远程服务不实现。

**数据与持久化。** `ResourceTarget{location:'local',userId,workspaceId?}`；查询结果带 `targetRevision`。用户级/工作区级启用偏好按原 owner 保存；仅本机筛选可作为界面偏好，不保存虚构远端设备。

**入口、状态与恢复。** 插件/技能页右上“当前电脑 / 当前用户”或真实工作区选择。`loading→local-ready|workspace-missing|failed`，远程入口只显示“未连接”且不接受提交。切作用域取消旧预览并还原筛选；目标删除要求重选；后端缺席保留阅读缓存，不允许写入。

**验收与任务文件。** 工作区切换不把旧请求写入新作用域；远程选项不回落本机；缺工作区仍可用户级管理。拟改 app 通用资源目标控件和宿主目标校验；技能 owner 消费公开目标契约，不自行解析设备路径。UX：`plugin-catalog.html`、`skill-catalog.html`。

## G25 本机技能目录与版本更新

**价值、机制与归属。** 在无在线服务时管理可溯源技能快照。Cindy `R/features/skillhub/SkillhubMarketListView.tsx` 保存分页与滚动，`M/skillhub/publishedComparison.ts` 有文件/总字节/差异限额且重验变化。既有技能插件拥有解析、阅读、克隆与更新比较。

**数据与持久化。** 目录项 `{sourceId,sourceRevision,skillId,version,digest,license,files[]}`；克隆 `{cloneId,originDigest,localDigest}`，三方比较基线不变。按用户/工作区保存于插件公开存储。版本来自本机索引；不存在服务时没有发布者权限、下载事实或在线更新状态。

**入口、状态与恢复。** 插件 → 技能页签 → 公开（离线目录）/本地 → 详情 → 查看新版差异 → 保留/另存新副本/应用。`empty→reading→ready|failed→comparing→conflict|review→committed`；本地有改动不覆盖，固定定义引用不自动升级。取消返回原筛选/滚动。来源不可用保留既有阅读与独立克隆，在线发布未连接。

**验收与任务文件。** 无真实目录为空；同名不同来源不合并；更新不改 Q3 的固定快照；冲突与超限不静默截断。拟改 `packages/topos-plugin-skill/src/node/` 目录/差异模块、`src/surface/SkillCatalogPage.tsx`、`SkillReaderPage.tsx`、新增 `SkillUpdateReview.tsx` 与镜像测试。UX：`skill-catalog.html`。

## G29 本机 API 配置导入

**价值、机制与归属。** 迁入已有端点且不泄露凭据。Cindy `M/provider-import/local/sources.ts` 静态解析 JSON/JSONC/TOML 与特定数据库，限制读取、不执行 CLI；草稿确认前重验。Topos 复用 `local-model-import.ts` 与 `ModelExchange`；具体来源仍由 `distribution/topos-model-import-sources.json` 声明。

**数据、持久化与范围。** `ModelImportPreview{sourceId,sourceLabel,format,protocol,endpoint,models[],hasCredential,draftId,digest,issues[]}`；秘密仅宿主暂存，确认后进既有凭据存储。模型来源为当前用户配置；不改源文件，不转移登录会话。协议真实未装配时只能保留配置摘要，不能显示连接成功。

**入口、状态与恢复。** 设置 → 模型来源 → 从本机应用导入 → 选择来源 → 扫描 → 脱敏预览 → 勾选凭据迁入 → 确认。`missing|unsupported-format|unsupported-protocol|needs-input|read-error|ready` 沿用现有状态；取消销毁草稿；来源变化、超时与用户切换使确认失效。首期 JSON 支持沿用现状；JSONC/TOML 仅已有可用解析能力时接入，缺依赖显示格式暂不支持，不自制正则解析 TOML。

**验收与文件。** JSON 中动态引用不执行；不读 OAuth token；API key 不进 DOM/日志；重验来源变化拒绝；messages 协议缺传输不能作 ready。拟改 `packages/topos-host/src/local-model-import-{schema,mapping,files}.ts`、`local-model-import.ts`、发行声明、app 现有导入对话框及镜像测试。UX：`model-import.html`；具体来源矩阵见下文。

## G32 模型收藏、参数偏好与本地推理

**价值、机制与归属。** 快速复用精确模型和参数，管理可用本机推理服务。Cindy `M/host-settings/appSettingsSections.ts` 声明 favorites 含推理强度/Fast，`R/components/settings/{OllamaProviderDetail,LlamaCppProviderDetail}.tsx` 独立管理列表、拉取进度、暂停/删除与重启。收藏属宿主通用模型偏好；引擎专用过程属新本地推理插件，平台不含品牌分支。

**数据与持久化。** `Favorite{sourceKey,modelId,profileId?,parameters,revision}` 按用户保存；能力变化后无效参数须标明。引擎 owner 保存 `{engineInstanceId,endpoint,modelDigest,loadState,downloadOperationId,settings}`，模型文件属于其授权目录，不进入平台插件安装根。会话记录启动模型/参数快照。

**入口、状态与恢复。** 模型选择器收藏动作；设置 → 模型来源 → owner 提供的本地引擎详情。服务 `unavailable→connecting→ready|failed`；模型 `absent→pulling→paused|verifying→installed→loading→loaded|failed`，删除需确认运行引用，暂停保留可验证部分，取消删除暂存但不删完整模型。无运行时仅展示安装/连接所需条件；无下载源可选择本机模型，不自动联网。

**验收与文件。** 相同 modelId 不同 source 收藏分离；收藏失效不悄悄换模型；拉取取消可恢复或清暂存；磁盘不足不发布；删除被占用模型阻断。拟改宿主模型偏好和 app 模型选择器；拟建 `packages/topos-plugin-local-inference/src/node/{engine-control,model-store}.ts`、`src/surface/LocalModels.tsx` 及镜像测试；发行接线后再实现。运行时交付选择见 Q6-3。UX：`local-models.html`。

## G34 按入口的记忆与压缩政策

**价值、机制与归属。** 用户能知道每个运行入口使用什么记忆、何时生效和重置范围。Cindy `R/components/settings/MemorySection.tsx` 区分原生入口与统一记忆，异步失败回滚并标新会话生效；`CompactionSection.tsx` 以 owner generation 防旧响应。记忆、上下文与外部运行时插件各自贡献控制项，平台仅聚合。

**数据、持久化与作用域。** `EntryPolicy{entryRef,revision,capabilities:{toggle,reset,compression},enabled,effective:'next-session'|'immediate',resetScope,compression?}`；各 owner 保存用户默认、工作区覆盖，运行保存已解析快照。缺失压缩能力时不显示虚构百分比字段；不从平台直接改外部配置。

**入口、状态与恢复。** 设置 → 个性化 → 按运行入口分行；管理动作进入 owner 设置，重置二次确认明确范围。`loading→ready|unsupported|failed→saving→ready`；失败保持旧值；重置 `confirming→resetting→completed|partial|failed`，不能取消已提交删除，不提供虚假撤销。缺 owner 不禁用其他入口。

**验收与文件。** 新设置不改正在运行的快照；重置不跨用户、不跨未经授权的入口；失效响应不覆盖当前主体。拟改 `packages/topos-plugin-memory/src/node/settings-control.ts`、上下文/外部运行时各 owner 的公开设置贡献及其 surface；app 只调整通用设置渲染接线。UX：`memory-policy.html`。

## G38 大型动态壁纸本机导入

**价值、机制与归属。** 有界传输较大文件，失败后保留原壁纸。Cindy `M/wallpaper-video.ts` 校验长度/摘要、去重并回收缓存，原生媒体协议读取；Topos 主题插件解释媒体，宿主提供领域无关分块传输，不抬高控制帧限额。

**数据与持久化。** `Transfer{uploadId,ownerGeneration,totalBytes,nextChunk,digest,expiresAt}`；`WallpaperAsset{blobRef,mime,bytes,digest,posterRef?,motion}`。拟定单块 1 MiB、最多单个活动上传、图片 20 MiB/视频 100 MiB 的产品限额（是目标设计值，不是现有支持），流式校验、背压；主题 owner 持久化资产引用，公开回收贡献清理未引用暂存。

**入口、状态与恢复。** 设置 → 外观 → 选择壁纸，`empty→selecting→transferring→validating→ready|unsupported-codec|failed|cancelled`。读取中可取消；完成前不替换既有引用；崩溃过期回收。视频静音、页面离开释放播放；减少动态显示封面，减少透明使用实底。无封面/不支持解码则保留旧壁纸并给出选择静态图片路径。

**验收与文件。** 超限、块重放、乱序、摘要错拒绝；100 MiB 不转 base64 单帧；取消不残留引用；亮暗与减少动态均能阅读正文。拟增宿主 `resource-transfer.ts` 及公开传输契约，主题 owner `src/node/wallpaper-transfer.ts` 与既有 surface；桌面只提供通用文件令牌与资源读取。UX：`wallpaper-import.html`。

## G40 本机迁移助理

**价值、机制与归属。** 一次预览多类可迁入设置，明确冲突与未完成项。Cindy `M/setup-migration/{plan,apply}.ts` 分开只读比较与逐 owner 应用，一项失败不阻止其他项；`R/components/settings/SetupMigrationSection.tsx` 保留一次性清单。本设计宿主中性编排，配置来源发行声明/适配插件拥有，跨机通道不做。

**数据与持久化。** `MigrationPlan{planId,targetRevision,sourceDigest,items[{ownerRef,key,kind,decision:'copy'|'same'|'keep-local'|'unsupported',requiresCredentialConsent}]}`；`MigrationReceipt{planId,items,outcome}` 存用户级宿主文档；每项真正设置仍由 owner 写自己的存储，不能复制整个目录。

**入口、状态与恢复。** 设置 → 通用 → 迁移助理，选择本机文件/已授权来源 → 配置与历史分类预览 → 冲突逐项选保留本机或另存 → 确认 → 结果清单。`empty→scanning→review→applying→completed|partial|failed|cancelled`；默认保留本机设置，秘密单独同意；执行取消停止未开始项，已成功项不回滚，结果可只重试失败项。Q3/Q6 owner 不可用则列受影响项；远端来源未连接。

**验收与文件。** 变化目标必须重预览；局部失败不伪装全成功；凭据不在迁移日志；界面偏好不覆盖未选择项。拟增宿主 `migration/{plan,apply,receipt}.ts`，app `features/preferences/ui/MigrationAssistant.tsx`；消费 G29/G58 与各 owner 公开入口。UX：`migration-assistant.html`。

## G58 第三方 AI 工具本机历史导入

**价值、机制与归属。** 历史可搜索、可阅读，并能作为新 Topos 任务的独立上下文。Cindy `M/session-import/{scan,executor,writer}.ts` 扫描去重、隐藏任务写入、校验发布、逐条回执与恢复；`sources/index.ts` 注册 11 个来源。其原生资料写回与续做验证不迁入 Topos。新历史适配插件拥有工具格式，Q1 宿主负责中性发布。

**数据与持久化。** `HistoryCandidate{candidateId,adapterId,sourceSessionKey,sourceDigest,formatVersion,title?,projectLabel?,createdAt?,updatedAt?,bytes,availability,issues[]}`；原路径 locator 仅适配器私有。`Provenance{adapterId,formatVersion,sourceSessionKey,sourceDigest,importedAt,losses[]}` 随新副本存档；导入账本按用户+目标工作区+适配器+来源身份+摘要去重，消息稳定 key 保证恢复幂等。原目录只做来源说明，默认不绑定为可执行工作区。

**入口与流程。** 设置 → 任务导入：保留“Topos 任务文件”，新增“其他工具历史”。用户选择来源与只读授权范围后扫描；按来源/项目筛选，分页选择 → 预览消息、附件范围、缺失/格式限制 → 明确目标工作区 → 导入独立副本 → 查看结果/失败重试。工具与格式来自适配器响应，不在 app 硬编码来源菜单。

**状态与恢复。** 扫描 `idle→scanning→ready|empty|partial|failed|cancelled`；单项 `queued→reading→normalizing→staging→verifying→published|failed|cancelled`。停止不撤回已发布项；崩溃将未发布暂存清理或校验恢复，来源变化需重新确认，不自动导入新内容。未知格式不创建空任务；缺解压/数据库能力只标相应来源不可用，不启动来源 CLI。适配输入上限提案：单文件 128 MiB、展开总量 512 MiB、单行 4 MiB、批次 100 项、扫描 10,000 项；触限明确说明并允许缩小范围，不能静默截断。

**内容与权限。** 历史工具调用/结果仅证据文本，不产生 `tool.request` 或待审批状态；不导入原生 session ID、OAuth、环境变量、执行权限与引擎状态。附件仅复制显式选择且在授权根内的普通文件；缺失附件可选择跳过并写入损失清单，不能伪造内容。含注入标记或来源系统消息作为来源证据保存，不成为 Topos 系统指令。新用户输入才启动新运行，并重新选择模型和授权。

**验收与文件。** 每个来源至少正常、撤回/分支、损坏、超限、来源变化夹具；跨主体隔离、并发重复提交、停止边界和崩溃重启必须覆盖。适配后校验条数/稳定 key/内容摘要；失败无半成品；结果触发目录与索引刷新。拟建 `packages/topos-plugin-history-import/src/{manifest,node/adapters/*,node/import-control,surface/HistoryImport}.ts(x)`；在公开契约增加通用种子发布请求，由 `packages/topos-host/src/task-seed.ts` 适配；Q1 维护事件语义与索引失效。下表逐工具约定，UX：`history-import.html`。

### G58 逐工具格式矩阵

以下路径只属于适配插件/发行数据，禁止进入平台代码。格式来自 Cindy 对应 `M/session-import/sources/<name>.ts` 的读取机制，不等于 Topos 已支持；实施需用本机脱敏夹具验证 schema。所有来源导入为独立副本。

| 来源 / 源码                      | 本机发现与格式                                                    | 标准化要点 / 依赖降级                                                                                          |
| -------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Claude Code / `claude.ts`        | 授权配置根 `projects/*/*.jsonl`，旁挂 `subagents`、`tool-results` | 主对话 JSONL 文本/块；子会话仅计数、工具输出只证据；不改写或复制回来源目录                                     |
| Codex / `codex.ts`               | 授权 home 的 `rollout-*.jsonl[.zst]`                              | thread 身份与 history_base 祖先分段；祖先缺失明确损失，未知压缩或无 zstd 解码能力禁用该项                      |
| Pi / `pi.ts`                     | 授权会话根 JSONL，首行版本，id/parentId 树                        | v3 当前分支，拒绝未知较高版本；不保留原生续做文件身份                                                          |
| OpenCode / `opencode.ts`         | 旧 `storage/session,message,part` JSON；新版 SQLite v1/v2 表      | 数据库优先且去重，revert 截断；一致性只读快照需包含 WAL，不复制活跃 db 后假定一致；无安全读取器时只支持旧 JSON |
| Gemini CLI / `gemini.ts`         | `tmp/*/chats/session-*.json[l]`；项目映射文件                     | 按 id 合并、应用 set/patch/rewind；新版 JSONL 优先；未知 patch 语义阻断而非丢弃                                |
| Cursor CLI / `cursor.ts`         | `projects/*/agent-transcripts/**.jsonl`                           | 读 role/message 内容与 turn_ended，抽取 user_query；缺工具结果/逐条时间写入 losses；不承诺 IDE 数据库格式      |
| Qwen Code / `qwen.ts`            | `projects/*/chats/*.jsonl` 及 archive                             | uuid/parentUuid 当前分支、同 uuid 合并 parts；死分支不作为当前正文                                             |
| Kimi / `kimi.ts`                 | Code 的 state.json + agents/main/wire.jsonl；CLI 的 context.jsonl | append/undo/clear；两代身份前缀隔离；子会话只计数；未知撤回事件拒绝                                            |
| Factory / `factory.ts`           | sessions 或 projects 下 JSONL                                     | session_start/message 内容块；源码自己注明格式非官方完整说明，Topos 兼容范围**未确认**，先列未适配             |
| WorkBuddy / `workbuddy.ts`       | projects 下 JSONL 两类 message/function_call 结构                 | skipRun 注入跳过，不读取连接器/密钥；无官方存储说明，Topos 兼容范围**未确认**，先列未适配                      |
| DeepSeek Harness / `deepseek.ts` | sessions/storages 的 session.vN.jsonl[.zstd]                      | 取最高版本，v>4 拒绝；子会话计数，seed 段按来源语义标记；压缩能力缺席禁用，不丢失祖先上下文后声称完整          |

### G29 与 G40 配置来源矩阵

| 来源             | Cindy 机制 / Topos 实际基线                                    | 本期设计                                                                                      |
| ---------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Claude Code      | Cindy JSON env；Topos 已声明 JSON 摘要、messages 尚不支持      | 只读 ANTHROPIC 静态设置；无真实 messages 传输保留 unsupported-protocol；不读取或采用 OAuth    |
| OpenCode         | Cindy JSON/JSONC provider/auth；Topos JSON 的兼容端点子集      | JSON 保留，JSONC 依已有解析器；动态 env/file 引用不展开，API 类型凭据单独确认                 |
| Codex            | Cindy TOML，auth 仅适用原生提供方；Topos config.toml 为 opaque | 有 TOML 解析器和真实协议时才生成可导入草稿；禁止把原生 auth 随意配到其他端点                  |
| CC Switch / Alma | Cindy 特定 SQLite 查询/静态配置                                | Topos 未有声明/安全数据库读取器，机制迁移**未确认**；保持未适配，不能扫描其全目录或臆造表结构 |

## G61 存储目录、缓存与可恢复维护

**价值、机制与归属。** 默认导出真正落盘、只删除自己可删的内容并能恢复失败。Cindy `M/task-export-settings.ts` 保存目录授权；`R/components/settings/StorageManagementCard.tsx` 扫描、schedule、getLastResult，`M/localDb/` 启动前维护。Topos 沿用 JSONL/Blob 存储，不新增 SQLite/VACUUM 模仿。

**数据与持久化。** 复用 `StoragePreferences` 的 dialogue/projects/exports、historyWarning 和 `CleanupPlan` 的 queued/claimed/recovery-required；新增目录授权 `{grantId,displayPath,revision}` 与恢复回执 `{planId,phase,originalRestored,backupRef,items}`。缓存 owner 贡献 `{resourceRef,digest,bytes,rebuildable,retainedReason,deleteCapability}`；不允许删缺 owner 授权的共享缓存。按用户配置；维护租约跨 CLI/桌面进程。

**入口、状态与恢复。** 设置 → 存储：目录位置 → 真实占用 → 可重建缓存 → 历史维护。默认导出用 grant 原生写文件且不覆盖同名；授权失效回到选择器。历史 `scan→review→confirm→queued→claimed→completed|partial|failed|recovery-required`；queued 可撤销，执行后只能从备份恢复。重启走 Q5；没有独占租约/可信备份路径禁用安排。恢复待处理时只读展示，不能继续新清理；清理前复验保护状态与摘要，变化项跳过。阈值仅提醒不自动删，权限/体积未知显示未知。

**验收与文件。** 导出取消/同名/失效授权；运行、审批、草稿、置顶保护；来源改变跳过；跨卷备份、断电、租约竞争；缓存不能删用户附件；失败恢复状态可达。拟改 `packages/topos-host/src/storage/{directories,cache,history-startup,history-plan,lifecycle}.ts`、桌面导出保存桥、app 存储页与回执、真实缓存 owner 贡献及镜像测试。UX：`storage-maintenance.html`。

## G62 本机用量图表

**价值、机制与归属。** 看清 token 趋势和记录覆盖范围。Cindy `M/product-token-usage/{ledger,reporting}.ts` 与 `R/components/settings/usage/` 聚合每日量、热力图与模型堆叠。Topos app 消费现有宿主 `usage/query.ts` 唯一查询，不另建计费账本或统计事实源。

**数据与持久化。** 现有 UsageRow 以 `runId/settledSeq` 去重，token 允许 null；拟增响应 `{timeZone,coverage:{basis:'retained-events',earliest?,issues[]},days[{day,tokens,byModel}],streak}`。仅当前用户授权工作区，界面筛选偏好可保存；投影缓存可重建。历史清理后统计随保留事件减少，不宣称终身累计，导入的第三方历史不自动算本机运行 token。

**入口、状态与恢复。** 设置 → 用量历史，范围与日期在同一行，概览→活跃热力图→按模型每日堆叠→明细/CSV。`loading→ready|empty|partial|failed`；缺失不能算零，图同时给表格与文字数值；失败保留上次快照并注明更新时间。远端汇总未连接，不画假设备。

**验收与文件。** 时区/DST/跨日、重复 settle、未知 token、不完整数据、历史删除后重算；图与 CSV 同总量；键盘可查看日期。拟改 `packages/topos-host/src/usage/{query,types}.ts`，app `features/diagnostics/model/` 投影及 `ui/UsageCenter.tsx`、图表组件和镜像测试。UX：`usage-history.html`。

## G63 本地可信更新、组件版本与许可

**价值、机制与归属。** 知道实际运行版本并在安全时机更新。Cindy `M/updateService.ts`、`M/agent-app-update/` 保存下载/重启状态，`R/components/settings/AboutSection.tsx` 查询实际 binary 并走统一忙碌门禁。Topos 宿主汇总、桌面壳可信安装、各运行组件 owner 管自己版本。

**数据与持久化。** `VerifiedRelease{candidateId,version,platform,arch,digest,signatureKeyId,compatibility,rollbackSupported}`；`UpdateReceipt{operationId,from,to,phase,backupRef,result}` 由原生安装桥保存，宿主只引用。`ComponentFact{label,actualVersion,status,licenseRef}` 来自受控探测或构建元数据，禁止任意包指定执行命令。许可证来自真实发行资源。

**入口、状态与恢复。** 设置 → 关于 → 组件/许可/选择本机安装包。`empty→hashing→verifying→blocked|ready→waiting-idle→restarting→installing→verified|rolled-back|recovery-required`。现有 `update-preparation.ts` 只有摘要与 intent，必须保留“真实性不可验证/安装不可用”；签名与兼容验证、Q5 租约、可信安装桥齐备才开放安装。缺签名发行源保持在线未连接；用户可取消等待，不能强杀安装。

**验收与文件。** 摘要正确但签名错也拒收；平台/架构不符拒收；任务、未保存和导入阻断；重启前重验；安装后探测真实版本，失败恢复旧版本；许可缺失明确缺失。拟改 `packages/topos-host/src/{update-preparation,about/components}.ts`、`packages/topos-desktop/src-tauri/src/` 新增通用本地安装桥与平台适配、app 关于页；具体组件更新通过 owner 公开入口。签名信任见 Q6-2。UX：`about-update.html`。

## G64 本机异常观测与诊断导出

**价值、机制与归属。** 可靠区分异常退出与普通断连，提供可核对的本机报告。Cindy `M/crash-diagnosis.ts` 取 startup reports，`M/log-upload/collect.ts` 白名单采集与脱敏；上传后编号由服务返回。Topos 宿主安全收集、原生生命周期桥记录异常证据，本轮无上传。

**数据与持久化。** `ExitEvidence{runId,startAt,endAt?,nativeReason?,cleanExit:boolean}`；无明确 native reason 标“上次未正常退出”，不武断称崩溃。`DiagnosticPreview{previewId,digest,sections[],bytes,redactionSummary,expiresAt}` 复用现有安全 collector；异常标记按本机应用生命周期保存，报告按当前用户授权导出。默认排除会话正文、提示词、文件内容与秘密。

**入口、状态与恢复。** 设置 → 关于 → 诊断预览 → 选择范围 → 导出本地文件；上次异常提示可查看/忽略。`idle→collecting→review→exporting→exported|failed|cancelled`；采集/保存可取消，磁盘错误保留预览；关闭页释放暂存。上传与匿名统计显示“未连接”，无可开启开关、无远程编号；本地文件名不称诊断编号。

**验收与文件。** 普通网络断连不造崩溃；脱敏夹具含密钥/邮箱/路径；包不含正文；文件保存失败不显示成功；用户代次变化阻断导出。拟增桌面 native exit-evidence 桥，改宿主 `diagnostics/{snapshot,selection,sources}.ts`、app 诊断预览与镜像测试。UX：`diagnostics-help.html`。

## G65 本机帮助与反馈材料

**价值、机制与归属。** 找到下一步可执行动作。Cindy `R/components/settings/{HelpSection,HelpAssistantPanel}.tsx` 与 `R/features/issue-tracker/` 分开静态帮助、模型问答和问题服务。宿主/app 提供本机帮助目录，帮助助手为可选插件，真实支持链接由发行层声明。

**数据与持久化。** `HelpEntry{key,version,title,body,actions[{kind,target}],license?}`；`FeedbackDraft{version,summary,reproduction,diagnosticRef?}` 为当前用户本机草稿；诊断附件必须显式选入。模型帮助仅使用公开知识与用户输入，不自动取会话正文。

**入口、状态与恢复。** 设置 → 帮助 → 入门/导入限制/维护恢复/反馈材料。`ready|empty|failed`；反馈 `editing→exporting→exported|failed`，失败保留输入，取消不删草稿。无帮助助手只保留离线阅读；无支持渠道不写“联系支持”或假装提交工单。重开引导沿用既有入口，不改壳门禁。

**验收与文件。** 帮助动作指向真实注册位置；知识版本不适配显示范围；无模型不发送；支持链接缺席仍能导出材料。拟改 app `features/diagnostics/ui/HelpCenter.tsx`、帮助数据目录、发行支持配置；可选助手新增独立插件后再接线。UX：`diagnostics-help.html`。

## G69 退役通知与替代迁移

**价值、机制与归属。** 只向真实受影响安装解释停服与替代路径。Cindy `shared/featureRetirements.ts` 是离线元数据，`R/features/plugin/RetiredFeatureDetail.tsx` 不挂载旧插件界面，替代仍需确认。Topos 宿主拥有中性退役匹配，具体清单由发行层或原 owner 提供。

**数据与持久化。** `Retirement{noticeId,revision,sourcePackage,versionRange,effectiveAt,reason,replacementRef?,migrationCapability?}`；`Acknowledgement{noticeId,revision,installationId,seenAt,dismissedAt?}` 存用户级账本。匹配安装事实，不仅按显示名；用户数据与旧授权事实保留，但旧权限不自动授予替代包。

**入口、状态与恢复。** 插件真实受影响项 → 退役说明 → 稍后提醒/检查替代包/卸载。`unaffected|unread→viewed→dismissed|replacement-review→migrating→completed|partial|failed`。未受影响不提示；无替代来源只保留说明与数据导出。失败保留旧数据，不恢复执行已退役代码；替代安装走 G23，数据转换由 owner 提供 peers 契约。

**验收与文件。** 范围外版本不提醒；通知新修订可再提示但同修订不重复；旧代码不激活；替代权限重新确认；迁移取消保留数据。拟增宿主 `plugin-retirements.ts`、发行退役 JSON，改 app 插件详情通用状态页及镜像测试；平台不硬编码清单内容。UX：`retirement-notice.html`。

## G70 外部引擎扩展包管理

**价值、机制与归属。** 管理实际执行引擎自己的资源包，避免与 Topos 插件混淆。Cindy `R/components/settings/PiPackagesSection.tsx` 调用 listPiPackages/mutatePiPackage 并订阅变更，按资源与作用域区分。既有外部运行时插件扩公开包管理能力，平台不安装该类包。

**数据与持久化。** owner 返回 `EnginePackage{packageRef,engineRef,scope,version?,origin,resources[],enabled,capabilities}`；变更输入 `{action,packageRef,scope,expectedRevision,requestId,consentToken}`。账本与恢复由引擎 owner 保存，工作区包只影响所选工作区；来源可为已授权本机目录/包，不默认拉远端源。

**入口、状态与恢复。** 智能体 → Agent 运行时 → 所选运行入口 → 扩展包（入口由贡献声明，不在平台新增品牌设置分类）。`unavailable→listing→ready|empty|failed→review→waiting-idle→mutating→completed|partial|failed`；安装命令/脚本必须独立授权，展示来源与资源，不继承任务授权。运行占用阻断，取消不杀主引擎；失败保留执行回执与可重试项，若供应方不支持回滚明确说明。

**验收与文件。** 无包管理能力禁用但其他运行能力可用；工作区操作不写用户级；不透传任意命令；安装仅获对应授权后调用；工具失败返回真实退出结果。拟改 `packages/topos-plugin-external-agent/src/node/engine-packages.ts`、manifest 公共贡献、`src/surface/EnginePackages.tsx` 及镜像测试；不调用平台插件安装器。UX：`runtime-packages.html`。

## 分批实现与行为验收计划

1. 冻结 Q6 安装事务、Q1 历史种子、Q3 伙伴快照、Q5 重启租约接口；先取本机夹具，明确压缩/数据库/签名解析能力。没有实际接口不做假成功按钮。
2. 先实现 G22/G23/G24/G25 与发行数据，复用同一个安装账本；目录、安装确认、CLI 恢复一起接通。
3. 并行推进 G29/G40 与 G58 逐工具适配；先 JSON/JSONL 已确认格式，数据库/压缩格式按真实能力开放。每个工具必须有识别、标准化、变化重验与损失回执，不能以通用 JSON 解析器宣称兼容。
4. 各 owner 实现 G17/G32/G34/G38/G70；依赖缺席不阻止其他 owner。模型能力与资源传输从真实选择器贯穿到持久引用。
5. G61/G63 依赖 Q5 维护窗口；G62/G64/G65/G69 可先做本机投影与离线内容。最后完成交互、失败、取消、恢复与亮暗/窄窗原生验收。

后续实现仅跑受影响包 Vitest、typecheck/lint；核心语义做 Red→Green→Refactor→Wire 与变异检验，覆盖原子发布、权限增量、跨主体、来源变化、停止/恢复和租约。界面不做文案/颜色断言；原生验证包含 macOS/Windows 文件授权、跨卷/断电恢复、可信更新、媒体解码、减少动态/透明和键盘焦点。

## 本轮设计回执

- 功能：18 个 G 单元；仅设计，不报告产品能力已补齐。所有新接口均为提案，既有接口能力限制逐节列明。
- 场景：旧 v6 13–16、28–30、31–47、76/78/81、107、112–118、124、129–133、138–140、143、147–167、169 为相关设计映射；新增 Q6 页面 ID 见索引。不宣称逐个旧场景已实现或验收。
- 初稿：16 份自包含 HTML，内联中性主题 token，`scheme=dark`，各有默认主态与 `state=empty/loading/error`；本地文件元数据预览只使用用户选中的真实文件，不模拟持久化成功。
- 未完成：产品代码、逐工具运行夹具、产品测试/构建、原生真机验证均按本轮范围不执行。三项实现前裁决见 `open-questions.md`。
- 边界登记、task/context 已执行；文档/HTML 静态核对与浏览器初稿观察的实际结果补在 UX 索引，不将其等同产品验收。
