# Q6 目录、模型与本机维护：实现 A 回执

本轮仅修改能力层、发行声明与行为测试；未修改产品界面、gallery 或旧 HTML。未提交、未修改锁文件。本回执是部分交付，不代表 18 个功能单元全部实现。

## 能力核对

| 功能              | 本轮可验证结果                                                                                                                    | 未完成项与原因                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G17 本机伙伴包    | 无新增发布行为                                                                                                                    | Q3 伙伴公开创建/快照端口未合入；第三方角色格式适配也尚未实现，不能把历史消息适配当作角色导入                                                                                           |
| G22 本机目录/草稿 | `plugin.catalog.inspect` 只读真实目录，`preview-install` 冻结并校验制品后进入既有安装服务；线上明确未连接；发布草稿沿用既有接口   | 目录响应为连接期快照；尚未实现持久来源索引和离线过期缓存；目录元数据尚缺许可、版本和平台检索字段                                                                                       |
| G23 包生命周期    | 版本化 ZIP 安装；升级/卸载检查、确认入持久队列、排队取消、旧包备份、恢复预览；启动发现前恢复；升级提交失败撤回旧包                | 跨进程维护租约消费点已提供，生产组合根尚缺 Q5 维护接线，队列保持等待；权限增量目前为完整声明预览，未生成专门差异字段                                                                   |
| G24 本机目标      | 复用现有当前用户安装账本与工作区校验，不新增远端设备                                                                              | 未新增统一 `targetRevision` 契约，不能声称作用域选择能力全部实现                                                                                                                       |
| G25 技能版本      | 无新增行为，保留既有阅读与独立克隆                                                                                                | 版本目录、三方差异及冲突应用尚未实现                                                                                                                                                   |
| G29 API 配置导入  | 沿用已有静态 JSON 导入、来源声明、脱敏与摘要重验                                                                                  | 本轮未扩展格式；无已装配 JSONC/TOML 解析器，不增加未批准依赖、不用正则替代解析                                                                                                         |
| G32 收藏/推理     | 用户级模型收藏与参数偏好；精确绑定来源/模型；本机推理插件配置、模型列表、显式拉取、进度/取消、占用检查后删除                      | 拉取任务仅当前进程内存回执，重启需重新发起以复用服务端文件；未实现持久任务恢复、显式装载/卸载或会话快照注入；服务配置不等于连通成功                                                    |
| G34 入口政策      | 无新增行为                                                                                                                        | 记忆、上下文和外部运行时 owner 的统一公开政策契约尚未接线                                                                                                                              |
| G38 分块媒体      | 主题 owner 真实控制入口支持 1 MiB 分块、单活动传输、顺序/总量/摘要校验、完成后进入原媒体库；失败不改变已选资源                    | 图片仍为既有 6 MiB，视频 100 MiB；本轮没有提高图片到设计目标 20 MiB。完成校验沿用 Web Crypto，有界读取完整文件，并非全过程流式摘要。崩溃残余暂存回收、完成中取消和原生文件令牌仍需补齐 |
| G40 迁移助理      | 无新增编排                                                                                                                        | Q1 历史发布与其他 owner 迁移入口缺席；逐项计划/持久回执尚未实现，不能用顺序调用旧确认接口冒充原子迁移                                                                                  |
| G58 历史导入      | 新插件的来源列表、显式目录扫描、预览、来源摘要重验、取消、用户隔离均有真实 control 入口；6 种格式子集静态适配；工具内容仅证据文本 | Q1 中性任务种子发布端口未提供，生产提交明确拒绝；没有独立副本、批量账本、幂等恢复、附件复制。其余 5 个来源分别声明暂不支持/未确认；逐工具完整夹具矩阵尚未完成                          |
| G61 默认保存/维护 | `task.export.save-default` 消费已保存且重新验证的 exports 位置，原子发布且不覆盖；未配置返回需要选择位置                          | 原生 grant 代次、缓存贡献和恢复材料仍由既有维护 owner 提供，本轮未扩展；失效目录当前返回失败，界面阶段需引导重新选择                                                                   |
| G62 用量投影      | 既有 `usage.query` 增加每日来源/模型 token、未知量覆盖和连续活跃天数，使用同一个过滤去重后的事实快照                              | 图表、表格与交互留待界面阶段；不提供金额或终身累计                                                                                                                                     |
| G63 离线更新      | Ed25519 离线签名 manifest 校验与 `local-update.verify`；签名绑定应用/版本/平台/架构/协议/长度/摘要，信任根仅组合根可注入          | 缺真实发行公钥和可信原生安装桥，始终保留安装不可用；未写 Rust 自动安装、安装后探测或回滚，不伪造发行密钥；组件与许可沿用已有事实                                                       |
| G64 异常观测      | 保留已有安全诊断收集与导出                                                                                                        | 未新增原生异常退出证据，普通断连不冒充崩溃                                                                                                                                             |
| G65 帮助材料      | 保留已有离线帮助入口                                                                                                              | 本机反馈草稿与材料导出尚未实现；无工单、上传、远程编号                                                                                                                                 |
| G69 退役替代      | 无新增行为                                                                                                                        | 离线退役元数据匹配、修订确认和替代迁移尚未实现                                                                                                                                         |
| G70 引擎扩展包    | 保留既有引擎能力                                                                                                                  | 当前公开引擎提供方未给出受控包管理端口；未透传任意安装命令，未借用平台插件安装器                                                                                                       |

## 公共接口与接线

### 安装服务（Q6 owner）

从 `@topos/plugin-runtime` 导入 `createPluginInstallationService`、`PluginInstallationPreview`、`PluginInstallationReceipt`、`PluginInstallationMaintenance`、`startFilesystemPluginRuntimeHost`。

```ts
type PluginInstallationMaintenance = (commit: () => Promise<void>) => Promise<void>;
// 维护 owner 必须在跨进程独占、没有运行中插件调用的窗口执行 commit。
startFilesystemPluginRuntimeHost({ ...options, installationMaintenance });
service.inspect(userId, source, signal?, action?: 'upgrade' | 'uninstall');
service.inspectRemoval(userId, pluginId);
service.inspectRestore(userId, operationId);
service.confirm(userId, { candidateId, generation, confirmationToken });
service.cancel(userId, operationId);
```

`installationMaintenance` 已被真实 `beforeDiscovery` 调用。缺端口时 queued 不生效；存在未决 prepared 时暂停本地发现，不加载半包。维护回调不是 UI 忙碌布尔值，也不能用普通重启检查代替跨进程租约。升级与卸载必须经既有确认 token，卸载不访问插件用户数据。

宿主真实 RPC：`plugin.install.inspect` 兼容原目录并接收 ZIP 文件；新增 `plugin.upgrade.inspect {source}`、`plugin.uninstall.inspect {pluginId}`、`plugin.restore.inspect {operationId}`；确认/状态/取消沿用 `plugin.install.*`。

ZIP 容器：根 `topos-package.json` 为 `{format:'topos-plugin',version:1,platforms,architectures,files:[{path,bytes,sha256,executable?}]}`；实际内容仅 `payload/<path>`。64 MiB 压缩包、128 MiB 总展开、16 MiB 单文件、4096 条目；拒链接、加密、多卷、ZIP64、危险路径和规范化重复名。全部文件校验后才写独立暂存，不执行入口脚本。

本机目录 RPC：`plugin.catalog.inspect {directory}` → `{catalogId,location,online,entries}`；`plugin.catalog.preview-install {catalogId,entryId}` → 安装预览。目录 `topos-catalog.json` 格式 `{schemaVersion:1,entries:[{id,label,file,sha256}]}`，file 仅同目录普通 ZIP 文件；1 MiB 索引/1000 条目，不返回私有路径；确认继续走安装服务。

### 模型、用量与本机保存（Q6 owner）

- `model.favorites.list {}`、`model.favorites.save {revision,profileId,parameters?,remove?}`：当前用户文档 `model-favorites.json`；原子修订，最多 200 项；参数白名单 temperature/topP/maxOutputTokens。不存在的模型标 missing，不换来源。
- 既有 `usage.query` 返回新增 `history:{coverage:{basis:'retained-events',unknownRuns,unknownDates},days:[{day,unknownRuns,models:[{model,sourceKey,tokens}]}],streak:{current,longest}}`；不另建统计账本。
- `task.export.save-default {workspaceId,sessionId,includeAttachments?}`：无默认目录为 `{state:'destination-required'}`；成功为 `{state:'exported',...发布回执}`。按既有任务导出权限、运行占用与附件规则生成内容。

### 更新验签（Q6 owner）

从 `@topos/host` 导入 `installLocalUpdateTrust(host, policy)` 和 `ReleaseTrustPolicy`。策略 `{applicationId,platform,arch,protocolMajor,keys:ReadonlyMap<string,KeyObject>}` 只能由发行组合根固定注入；RPC 不能提交公钥。

新增 `local-update.verify {candidateId,envelope:{keyId,payload,signature}}`。payload 是原始 UTF-8 JSON 字符串，signature 是 64 字节 Ed25519 签名的规范 base64。manifest 内为 `{schemaVersion:1,applicationId,version,platform,arch,protocolMajor,sha256,bytes}`；先重新读候选字节并核对原预览，再验签。策略轮换使旧验证失效。成功仅 `verified-blocked`，安装桥仍不可用。

### 历史适配（Q6 owner，消费 Q1 发布）

新包 `@topos/plugin-history-import` 导出 `HISTORY_SOURCES`、`normalizeHistory`、`NormalizedHistory`、`HistoryImporter`、`HistoryPublisher` 与 `historyControl`。

```ts
interface HistoryPublisher {
  publish(
    history: NormalizedHistory,
    provenance: { sourceId: string; digest: string },
    requestId: string,
    signal?: AbortSignal,
  ): Promise<{ sessionId: string }>;
}
const importer = new HistoryImporter(publisher);
```

这是切片内最小适配点，不是擅自替 Q1 定义平台种子协议。Q1 端口合入后，由适配插件通过正式公开贡献/peers 绑定；届时补 manifest 依赖，禁止从插件读取宿主内部路径。生产 `historyControl` 当前未注入 publisher，明确阻止提交。

control：`history.sources`、`history.scan {sourceId,directory}`、`history.preview {candidateId}`、`history.commit {previewId,requestId}`、`history.status`、`history.cancel`。同一 runtime+user 隔离扫描，重扫取消旧扫描/预览；文件只读且禁止最终链接，确认前摘要重验。单文件 32 MiB、单行 4 MiB、1 万记录、目录层级 8、扫描 1 万条、内存预览最多 20；比 spec 提案保守，触限明确失败，不截断。

适配子集：Claude JSONL、Codex 未压缩 response_item JSONL、Pi v3 分支、Cursor CLI JSONL、Qwen JSONL、Gemini 完整 JSON 快照。OpenCode/Kimi/DeepSeek 当前不支持；Factory/WorkBuddy 未确认。来源只承载文本与证据，不迁移授权、OAuth、执行队列或可运行工具请求。

### 本机推理与媒体（插件 owner）

新包 `@topos/plugin-local-inference` 导出 `InferenceClient`、`inferenceEndpoint`、`inferenceControl`、`INFERENCE_METHODS`。control 为 `inference.read`、`configure {revision,endpoint}`、`models`、`pull {model,confirm:true}`、`status/cancel {operationId}`、`remove {model,confirm:true}`，统一加 `inference.` 前缀。仅 HTTP 回环根地址，localhost 规范成 127.0.0.1；重定向拒绝；拉取必须看到真实 success 回执。普通请求 10 秒、拉取 30 分钟；响应 4 MiB/行 64 KiB。有其他客户端并发装载模型时，服务端占用预检不能替代全局原子删除租约，真机需核对。

新两包都默认关闭，已加入桌面发行清单并真实注册 control；未新增设置 surface，不自动安装运行时、不后台扫描来源。

主题插件新增 `theme.media.transfer.begin {bytes,sha256}`、`append {id,index,base64}`、`finish {id,displayName,posterId?}`、`cancel {id}`；begin 返回 `{id,chunkBytes}`。当前暂存归主题插件自有 `media/transfers`，不提高宿主控制帧上限。尚无第二个真实消费者，未把单一媒体需求上升为平台通用传输原语；这是相对 spec 的实现偏离，通用文件令牌/原生授权待 Q5 接线后再统一。

## 测试、变异与静态检查

开发中新增行为均先通过失败用例确认缺口，再连接真实 RPC/control。最终有效的定向命令使用 `pnpm --filter <包> exec vitest run <文件...>`，不要在 script 后额外插入 `--`。

| 包                              | 定向测试文件                                                                                                                                                                                                                   | 结果                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `@topos/plugin-runtime`         | `test/plugin-installation.test.ts test/portable-package.test.ts`                                                                                                                                                               | 2 文件、22 用例通过；含提交落账失败后旧包恢复     |
| `@topos/host`                   | `test/local-update-verification.test.ts test/model-favorites.test.ts test/plugin-local-catalog.test.ts test/release-manifest.test.ts test/task-export-save.test.ts test/usage/history.test.ts test/update-preparation.test.ts` | 7 文件、8 用例通过；验签相关 2 文件另复跑通过     |
| `@topos/plugin-app-theme`       | `test/media-control.test.ts test/media-transfer.test.ts test/public-surface.test.ts`                                                                                                                                           | 3 文件、6 用例通过；包含真实分块 control 到媒体库 |
| `@topos/plugin-history-import`  | `test/node/adapters.test.ts test/node/importer.test.ts test/node/control.test.ts`                                                                                                                                              | 3 文件、4 用例通过；缺发布依赖明确拒绝            |
| `@topos/plugin-local-inference` | `test/node/client.test.ts test/node/control.test.ts`                                                                                                                                                                           | 2 文件、3 用例通过；注入 HTTP 响应，不监听端口    |

变异：在 `release-manifest.ts` 临时把 `!verify(...)` 替换为 false，使错误签名绕过密码学校验；`test/release-manifest.test.ts` 变红 1 条，退出码 1。随后 finally 逐字节还原，SHA-256 `2c4327131e0739bd104badd64a956503ddbd1dc7bfdace930bb2e3d7313fb5f4`；原验签与 RPC 两文件复跑 2 条通过。测试能区分“摘要对但签名错”的关键失效。

上述五包 `pnpm --filter <包> typecheck` 与 `pnpm --filter <包> lint` 已逐包通过；新增 control 用例后的 typecheck 也已复跑通过。`git diff --check` 当前通过。

一次测试命令使用 `pnpm test -- <文件>` 导致 Vitest 未按文件过滤，意外扩大到对应包全部用例：runtime 453 条通过；主题包原 import 面守卫拒新增 node 内置导入，已复用现有 Web Crypto 摘要和插件私有目录修复，守卫未修改；host 多项监听锁端口用例在沙箱失败，已停止该次扩大运行，不能算通过，也没有反复重试。此后只运行上表相关文件。未运行全仓测试。

## 依赖、复验与下一阶段

- `@topos/plugin-runtime` 新声明 `fflate:^0.8.3`；本地使用已有缓存验证。新两插件只声明已有 workspace/runtime 与开发依赖。锁文件保持未改，指挥汇聚后统一安装/更新锁并复验发行构建。
- 本轮没有修改 Rust 文件，没有原生编译结果。待指挥提供可信发行公钥、安装桥；不能用仅验签通过替代安装与回滚验收。
- 真机验证：已安装本机服务的真实模型列表、拉取/取消后重试、磁盘不足、运行占用与删除；100 MiB 视频分块、解码/封面、关闭窗口/崩溃暂存回收；CLI/桌面并发维护租约和重启前恢复。上述没有真机证据，不计为已验收。
- 监听端口的宿主集成用例由指挥在可监听环境复验：`test/queued-race.test.ts`、`test/observability-rpc.test.ts`、`test/local-model-provider.test.ts`、`test/single-executor.test.ts` 等；本片上表新增测试本身不需要监听。
- 界面阶段等待 R1 应用壳合入，再用 gallery 真实组件重出初稿与对照图。旧独立 HTML 作废，本轮未据此宣称视觉通过。
- 阻塞解除后先对接 Q1 发布/Q3 伙伴/Q5 维护与原生端口，再补本表中明确未实现的自有能力。仍需补齐的功能不能仅靠合并这些跨组接口变成完成。

## 最终门禁

已执行 `sumi run check`，delta 档通过；边界已确认，无阻断 next。最后一次交付前再执行同一命令；该门禁不代替上列行为用例和未完成项验收。

补充：`test/usage/query.test.ts test/usage/history.test.ts test/usage/download-preview.test.ts test/usage/source-admission.test.ts` 4 文件 5 条回归通过。重建 runtime 声明产物后，`pnpm --filter @topos/host exec vitest run test/plugin-install-rpc.test.ts` 既有 RPC 回归 3 条通过。
