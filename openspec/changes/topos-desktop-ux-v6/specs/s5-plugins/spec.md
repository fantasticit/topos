# S5 插件集合、详情、来源与本地安装

2026-11-26。第一阶段规格，待指挥审阅。覆盖 **1 个能力项：C07 插件目录、安装与来源草稿**，拆为集合、详情设置、本地检查安装、来源草稿、发布草稿五个机制。本文中的新类型、RPC、存储键和状态为拟议契约，不表示当前产品已有。

## 1. 范围与证据

用户从「插件」集合查看真实插件、进入详情及设置；从本地内容形成候选，经检查、预览和确认后安装，失败可回退。外部服务仅提供未连接态及本机草稿，不访问公共索引、不下载、不发布。采用 Operate 模式，主要动作是查看、检查和确认，不将样本内容变为产品事实。

遵守本 change `design.md` 的本机闭环、缺席降级及兼容边界。四项「口径裁决」没有直接删除 S5 场景；本片删改推荐、认证、安装范围等来自真实能力限制，逐项见 §2。基础层统一写作「依赖 S1a 的 token、设置壳注册、集合壳、控件/浮层、背景合成原语」，不设计替代品。读取时 `slices/s1-interfaces.md` 尚不存在，实施前必须核对其最终接口。

### 1.1 Topos 当前事实

路径相对仓库根，符号用于复核定位；“已有”只指静态源码证据，不代表真机验收。

| 代码证据                                                                                                          | 已确认事实及限制                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-host/src/plugin-catalog-rpc.ts`：`pluginCatalogOf`、`listPluginCatalog`                           | 从运行时快照投影 manifest、版本、digest、bundled/local、状态及贡献；包路径与执行入口不下发 App。它是已装配目录，不是可安装市场。                                                               |
| `packages/topos-host/src/plugin-enablement-rpc.ts`：`listPluginRows`、`setPluginEnabled`                          | 已有启停、固定项、环境锁、必需依赖、模型槽、就绪说明；更改返回整张表。算法委托 `resolvePluginEnablement`，UI 不应复制判据。                                                                    |
| `packages/topos-host/src/control.ts`                                                                              | 已注册 `plugin.list`、`plugin.set-enabled`、`plugin.set-model`、`plugin.catalog.read`；最后一项读取插件贡献的通用目录，不是插件市场。另有进程授权 preview/confirm/cancel，安装不能冒充该授权。 |
| `packages/topos-host/src/daemon-plugins.ts`：`startDaemonPlugins`                                                 | 本地发现根为 `path.join(target.home, 'plugins')`，没有工作区参数。原型“只安装当前工作区”没有对应机制。                                                                                         |
| `packages/topos-host/src/capability-state.ts`                                                                     | 启停偏好是 DocStore `capabilities/disabled.json`，不按工作区存安装事实；损坏回退缺省启用，不能拿它充当安装批准账本。                                                                           |
| `packages/topos-plugin-runtime/src/local-plugin-loader.ts`                                                        | 发现非隐藏直属目录；先摘要再读清单，返回延迟 `load()`，加载前再验摘要。拒绝固定启用、embedded surface、迁移入口及重复插件/能力身份。                                                           |
| `packages/topos-plugin-runtime/src/package-digest.ts`                                                             | `pluginPackageDigest` 覆盖相对路径、可执行位和文件字节，确定排序并拒绝符号链接；不是只摘要 manifest。                                                                                          |
| `packages/topos-plugin-runtime/src/candidate-pipeline.ts`、`native-capability-policy.ts`                          | 协议、依赖与原生资格判定先于激活；可选依赖缺席保留其余能力。本地来源不能自授发行来源的原生能力 ceiling。                                                                                       |
| `packages/topos-plugin-runtime/src/host-runtime.ts`、`host-runtime-contract.ts`、`filesystem-host.ts`             | `startPluginRuntimeHost` 在发现前调用 `beforeDiscovery`，文件系统组合封装已透传；这是可复用恢复接缝。`beforeActivation` 已晚于发现，不能替代它。                                               |
| `packages/topos-cli/src/cli.ts`                                                                                   | CLI 也调用 `startFilesystemPluginRuntimeHost`；安装根若共享，恢复/发现并发约束不能只接桌面端。                                                                                                 |
| `packages/topos-plugin-runtime/src/workspace-catalog.ts`                                                          | 从仓库发行策略生成并暂存依赖闭包，包含构建期依赖收集；不是桌面安装入口，不能直接调用其清空目录的暂存流程。                                                                                     |
| `packages/topos-plugin-runtime/src/bundled-catalog.ts`、`bundled-loader.ts`；宿主 `plugin-catalog-trust.ts`       | 发行目录有 policy、依赖闭包及生产依赖摘要；结构校验特例以随发行物的真实位置为依据。本地内容、HTTPS 地址和摘要一致不等于认证。                                                                  |
| `packages/topos-app/src/features/capabilities/ui/CapabilityPane.tsx`；`src/app/composition/PluginCatalogPane.tsx` | 已有能力行/可配置行并按归属去重；新集合必须保留被拒命令归属和可行动原因。                                                                                                                      |
| `packages/topos-app/src/app/composition/PluginConfigPage.tsx`                                                     | 复用模型槽与插件 settings surface，经 `PluginSurfaceHost` 挂载；隐藏保留、失败重试、Esc 不返回，不能硬编码原型样本配置。                                                                       |
| `packages/topos-app/src/platform/desktop/pick-folder.ts`                                                          | 已有 `pickFolderPath` / `folderPickerOf`，调用 Tauri `pick_path`；浏览器目录句柄的 basename 不能当绝对路径，缺原生/宿主降级端口时不可假装支持。                                                |
| `packages/topos-core/src/scope/home.ts`、`src/index.ts`、`src/extension/index.ts`                                 | `userDataDocKey` 为公开导出，数据路径按作用域派生；`@topos/core/extension` 公开 `writeFileAtomic`，不复制原子写算法。                                                                          |
| `packages/topos-plugin-contract/src/index.ts`、`identity.ts`；运行时 `src/index.ts`                               | `pluginKeyOf`、`pluginPackageDigest`、`resolvePluginGraph` 已公开；本地纯检查目前不是独立公开接口，需要提取及导出。                                                                            |

### 1.2 Cindy 对标及取舍

摘要 `cindy-capability-research.md` 未单列完整 C07，因此补读 `/tmp/topos-cindy-ux-reference/apps/desktop/src/` 下列文件。以下不推断未读部分、不声称已运行 Cindy：

- `shared/pluginMarket.ts`：目录项、查询、详情、安装状态及来源类型分离；`marketSourceKey` 用结构化定位作为身份。Topos 同样分开运行目录、候选与来源，不搬服务器统计字段。
- `main/plugin-market/sources/parse.ts`：解析/归一 Git 与本地路径，拒绝嵌入凭据及控制字符，解析不等于存在性验证。Topos 外部链接只形成未连接草稿，不运行 Git。
- `main/plugin-market/sources/store.ts`：版本化 `sources.v1.json`、等价来源去重、原子写。其未知 schema 回空是 Cindy 的实现事实；Topos 推荐保留原数据并阻止覆盖，不照搬这一降级。
- `main/plugin-market/install.ts`：打包、inspect、`resolveConsent`、`commitCustomMarketPlugin` 分阶段；确认在提交锁之外，提交时还有锁内复核入口，临时内容 finally 清理。Topos 对标冻结候选、检查后确认、提交重验；不因此宣称已有压缩包格式或完整回滚。
- `main/plugin-market/ledger.ts`：安装来源/摘要事实、pending 账本及损坏/缺席区分；Topos 同样需要恢复事实，损坏不能当作空账本继续安装。
- `main/cindy-brain/pluginPublishingSource.ts`：来源投影核对记录、receipt revision 与包摘要，第三方来源不自动获得市场信任。Topos 只显示校验事实，不显示假认证。
- `main/cindy-brain/githubPluginRelease.ts`：链接解析、查询状态、下载及已检查候选安装分离；Topos 本轮不接该外部链，不虚构更新、远端身份或发布成功。

## 2. 场景清单及设计偏离

设计根 D：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。已逐一查看下列 16 场景的 `assets/v6/frames/{light,dark}-NNN.png`，另查看 `narrow-{light,dark}-05.png`（33）、`narrow-{light,dark}-06.png`（35）；窄窗映射来自 `capture-report.json`，不是按场景号猜测。S5 没有独立长图，长内容验收仍需覆盖。

原型字段/交互依据为 `catalog.js`、覆盖它的 `ux6-catalog.js`、`ux6-dialogs.js`、`settings-dialogs.js`、`ux6-controller.js`、`app.js`；结构样式核对 `design.css`、`ux6.css`、`meyli.css`。其中安装操作仅往样本 Set 加身份、检查更新只出样本提示，均不能迁入产品；当前返回逻辑不保留全部集合查询，产品须按下述返回契约完善。所有图均为事前参考，未与运行中的 Topos 逐图比较。

组件名为拟议实施目标，默认位于 `packages/topos-app/src/features/capabilities/ui/`；既有组合组件另列路径。具体样本标识不进入平台代码或测试。

| id               | 对应页面/组件                                         | 与图稿的偏离及理由                                                                                                                       |
| ---------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 31 已安装        | `PluginCollectionPage.tsx`、`InstalledPluginList.tsx` | 保留行式两列集合；数量取真实去重结果，删除样本卡和认证徽标，不重复挂“已安装”。作用域待 P1，不假装工作区隔离。                            |
| 32 已安装空态    | `InstalledPluginList.tsx`                             | 仅真实目录为空时出现；提供本地检查和浏览目录。发行已有插件时不制造空态。                                                                 |
| 33 市场          | `AvailablePluginList.tsx`                             | 保留搜索/来源筛选及集合结构；公共市场未连接，显示真实本地候选或空态。删除今日推荐/换一批、样本日期和认证；无更新数据不提供更新排序。     |
| 34 详情          | `PluginDetailPage.tsx`                                | 保留身份、事实行、介绍/更新/权限；只投影真实 manifest、摘要、依赖和来源。未安装无设置按钮，无更新历史用真实缺席态；不预设“公开/工作区”。 |
| 35 安装确认      | `PluginInstallDialog.tsx`                             | 实际版本、摘要、依赖、声明、生效时机替换样本；安装范围按 P1。删除原型提示，确认不等于授予运行/进程权限。                                 |
| 36 设置          | 既有 `src/app/composition/PluginConfigPage.tsx`       | 依赖 S1a 设置壳注册原语，复用模型槽/插件 surface；不在平台实现样本“页面贡献/预览方式”。无贡献时返回详情及实际管理动作。                  |
| 93 壁纸下确认    | 同 35                                                 | 依赖 S1a 背景合成/浮层原语，背景事实来自 S7；不内置样本壁纸或透明数值，浮层实底。                                                        |
| 113 本地安装     | `LocalPluginImportDialog.tsx`                         | 真实选择→检查→35；格式待 P2。推荐目录包时明确改为“选择插件目录”，不让文件控件接受未定义的格式。                                          |
| 116 加载中       | `PluginCatalogState.tsx`                              | 真实请求 pending 驱动，未知总量不用假百分比；已安装始终可达，等待依赖 S1a 原语。                                                         |
| 117 加载失败     | `PluginCatalogState.tsx`                              | 本地读失败可重试；外部未连接独立呈现，不指引无意义网络重试。保留已安装/本地检查路径。                                                    |
| 118 无搜索结果   | `PluginCatalogState.tsx`                              | 目录成功读取后过滤为空才出现；清除筛选恢复原目录。未连接不伪装无结果。                                                                   |
| 129 社区来源筛选 | `PluginSourceFilter.tsx`                              | 来源是溯源维度，不是信任等级；社区索引未连接时说明未连接，不展示样本三行。真实离线项可按来源身份筛选。                                   |
| 130 添加来源菜单 | `PluginAddMenu.tsx`                                   | 保留浏览目录/来源链接/本地内容入口；依赖 S1a 菜单原语，链接仅通往草稿。                                                                  |
| 131 来源链接     | `PluginSourceDialog.tsx`                              | 本地解析并说明服务未连接；不能将地址格式合法说成远端已验证。                                                                             |
| 132 发布草稿     | `PluginPublishDraftDialog.tsx`                        | 名称/版本/说明不预填样本；可保存未检查草稿，关联真实本地包才生成检查事实；真实发布不可用。                                               |
| 133 来源预览     | `PluginSourcePreview.tsx`                             | 展示用户输入/地址摘要、本机草稿作用域及未连接；不捏造名称、权限、认证或数量。“导入样本”改为“保存来源草稿”。                              |

交互与主题：宽窗两列、窄窗一列；搜索/筛选/动作允许换行，长名称可断行；正文独立滚动，确认内容可滚动且底部动作可达。焦点、菜单键盘、Esc 只关闭最上层浮层及焦点归还依赖 S1a 原语。详情返回保留页签、搜索、来源筛选、排序与滚动；设置返回目标只允许插件集合/详情的本地白名单结构，不接受任意 URL。正常行不摆重复成功标记，异常有文字与可行动入口，不只靠颜色。颜色只消费 S1a token、背景只合成一次；减少透明使用实底，减少动态使用静态等待，无必要位移动画。安装失败、取消、恢复态缺完整事前图，实施前须补图交指挥归档，本文不冒充这些图已完成。

## 3. C07 能力规格

### 3.1 数据形状、owner、作用域和存储

插件基础设施拥有通用 manifest/摘要/协议/依赖校验；宿主拥有文件访问、候选、确认令牌、安装事务和本机来源；App 只展示并调用管理入口。具体插件设置及业务数据仍由该插件拥有，经公开 dataDir/作用域存储，跨插件声明依赖并走 peers。S5 不增加业务插件，不硬编码具体插件的权限描述。

以下是拟议形状；未知 schema 主版本拒收并保留原文件，损坏不自动覆盖为空，缺席与失败不同。新命名空间实施前须查重所有权。

| 类型                       | 数据形状及含义                                                                                                                                                                                                                            | 作用域/持久化                                                                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PluginCollectionSnapshot` | `{revision,installed[],available[],sourceStates[]}`；installed 关联既有 `PluginListRow` 与回执；available 是尚未提交的真实候选                                                                                                            | 宿主快照；页签、查询、排序、滚动为窗口临时状态，不写会话事件                                                                                                  |
| `PluginSourceDraft`        | `{schemaVersion:1,id,revision,displayName?,kind:'external-link',locator,connection:'not-connected',createdAt,updatedAt}`                                                                                                                  | 当前用户；DocStore 通过公开 `userDataDocKey(userId,'plugin-management','sources.json')`，文档 `{schemaVersion:1,revision,sources:[]}`；无工作区/会话/运行归属 |
| `PluginInstallCandidate`   | `{candidateId,generation,manifest,digest,sourceRef,dependencyReport,declarationSummary,compatibility,blockingIssues[]}`；宿主另持 owner、文件路径和 staging 句柄                                                                          | 当前用户发起的临时候选；App DTO 不含包路径/执行入口。依赖保留 required、版本要求和解析结果，不复用只含 id 的既有列表摘要                                      |
| `PluginInstallPreview`     | `{candidateId,generation,title,version,digest,sourceSummary,scope,dependencies,declarations,canInstall,issues[],confirmationToken}`                                                                                                       | 窗口预览；令牌绑定当前用户、候选、检查结果、目录 revision 和目标；重启失效，不接受客户端替换 manifest                                                         |
| `PluginInstallTransaction` | 共用头 `{schemaVersion:1,operationId,ownerUserId,targetIdentity,phase,stagingRelative,createdAt,updatedAt}`；检查完成后加 `{pluginId,version,digest,targetRelative}`，确认后才加 `confirmationFact`，失败带 `errorCode`；按阶段作判别联合 | 安装范围待 P1；推荐数据目录级 DocStore `plugin-management/transactions/<operationId>.json`，包字节不塞 JSON                                                   |
| `PluginInstallReceipt`     | `{schemaVersion:1,operationId,pluginId,version,digest,sourceRef,installedAt,activation:'restart-required'}`；运行状态只关联最新 runtime snapshot                                                                                          | 推荐 DocStore `plugin-management/receipts/<operationId>.json`；不伪装当前用户独占，不下发他人草稿/私有源路径                                                  |
| `PluginPublishDraft`       | `{schemaVersion:1,id,revision,name,version,summary,inspection?:{digest,checkedAt},validation:'not-checked'                                                                                                                                | 'valid'                                                                                                                                                       | 'invalid',publication:'not-connected'}` | 当前用户；DocStore 通过 `userDataDocKey(userId,'plugin-management','publish-drafts',id+'.json')`，可重新打开/编辑/删除 |

`sourceRef` 是不透明来源身份；手工目录来源含宿主内部定位与真实摘要，App 仅获可展示摘要，不把用户的来源链接草稿冒充包来源。`dependencyReport` 包含必需/可选、版本要求、已满足目标及缺失问题。错误对象采用 `{code,retryable,remedy}`，界面映射“发生什么/原因/下一步”，不输出原始异常、敏感路径或内部标识；本地 operationId 不称服务登记编号。

数据目录级安装不等于用户级或工作区级安装，确认必须明确实际影响，P1 未裁决前不实现写入。草稿当前用户隔离，换用户关闭预览并失效旧令牌；工作区切换不能扩大批准范围。任务/运行日志不保存安装账本，不迁移或删除插件已有数据。

文档走注入 DocStore；需要原子文件写时用公开 `writeFileAtomic`。包目录由宿主注入路径派生，推荐既有 `<home>/plugins/<pluginKey>`，key 用公开 `pluginKeyOf`，staging 用同文件系统隐藏目录，loader 不可提前发现。包目录事务不等于单文件原子写，需单独恢复状态机。全流程不让插件读取宿主账本，不让 App 枚举任意文件系统。

### 3.2 集合目录

入口：「插件」→已安装/目录。已安装取 `plugin.list`，与等待重启的真实回执按插件身份合并；不能向 runtime snapshot 塞 active 状态。同一插件的能力行与可配置行只出现一份，运行状态、安装状态和用户启停意图不得互相代替。

可安装目录仅来自真实检查候选或将来明确交付的离线索引；发行目录只证明已交付，不自动成为可重装独立包源。本轮不创造静态离线市场清单。外部公共/社区索引只显示未连接；没有真实数据就不放推荐、更新日期、下载量或认证。

状态：`idle→loading→ready(nonempty|empty|filtered-empty)`；读失败 `loading→failed→loading`；外部为独立 `not-connected`，不设模拟重试成功分支。每来源单独报告，失败不清空已有安装项。响应绑定当前用户及请求 generation，旧响应不能覆盖新用户/新查询；离开取消读取，重开重新取事实，不撤销已确认提交。浏览器/旧宿主缺新增端口时保留既有列表与启停，说明新安装不可用，不伪装空目录。

过滤只作用于成功快照，清除过滤不改启停；来源身份不推断信任级别，排序只提供名称或真实存在的字段。读取失败、未连接、目录为空及搜索无结果必须分开。

验收：A01 同一插件在能力/目录两套投影中只展示一次；A02 四种缺席/失败状态可区分；A03 清除筛选恢复原项且不改配置；A04 倒序响应/换用户旧响应不污染当前结果；A05 读取消或单一来源失败不影响已有运行。

### 3.3 详情、设置及启停

入口：集合行→详情→设置。详情取实际 manifest/检查副本、版本/digest/来源；说明和贡献标题仅从清单读取，不由平台按插件名合成。更新历史没有数据就显示缺席，不从版本号推断发布日期。

权限区区分声明、资格与实际授权：`declares` 不是权限白名单，工具/控制面/界面/存储声明不代表实际已授予访问。没有公开授权事实时说明不可用，不能填“已授权”。依赖名称动态解析，缺失用通用原因说明；内部 id 只留技术明细，不进标题/提示/aria-label。安装确认不能调用或替代进程授权确认。

设置依赖 S1a 注册原语，复用 `PluginConfigPage` 的模型槽及插件自己的 settings surface，无贡献就不显示假字段；surface 失败可重试/返回，插件消失导航回集合。模型候选依赖 S3 公开接口，不修改其选择器或模型文档。

启停复用 `plugin.set-enabled` 整表回执，固定、环境锁、必需依赖、缺配置、下次运行生效以宿主为准。UI `ready→submitting→ready|failed`，防重复提交；失败后重读实际偏好/运行状态，不能把“已落盘但激活失败”回滚成旧 UI 或假成功。断线后重读，不自动重放确认操作。关闭设置保持既有保留层与 Esc 规则；返回恢复集合上下文，拒绝任意外部 returnTo。

验收：A06 无设置贡献不生成虚构表单；A07 固定/环境锁/必需依赖仍受约束，可选依赖缺席保留其余能力；A08 偏好保存后激活失败重读真实状态；A09 详情→设置→返回恢复查询且拒绝外部跳转；A10 检查/打开未安装详情不执行模块顶层代码。

### 3.4 本地检查、安装、取消及崩溃恢复

**格式待 P2。** 推荐首期完整预构建目录包：根 package.json、声明入口及运行依赖闭包，不运行 npm/pnpm、构建脚本、install hook 或联网补包。目录不是源码工程的同义词；协议合法不等于可运行。压缩文件没有已核实的桌面导入契约，不擅自承诺 zip/tgz。

真实入口为 130→113→目录选择→检查→34/35→确认→真实回执→31→重启后目录。选择复用 `pick-folder.ts` 的既有端口；它返回的是路径，宿主仍须验证和复制，不能把来自 App 的路径当授权证明或开放任意写入目标。浏览器缺真实路径端口时显示不可用，不使用 basename 假装绝对路径。

检查：用宿主受控隐藏 staging 冻结只读源；拒绝符号链接、特殊文件、越界路径、目标系统非法/大小写碰撞文件，保留执行位。设置有界尺寸、条目数、单文件和深度限制，实施前冻结常量及边界用例，不无限递归。冻结期间源变化可使复制失败或最终副本被重新检查，确认只能针对最终副本 digest，不保证源目录仍相同。只从副本读清单和整包摘要，提取复用 loader 的纯本地资格校验，禁止调用 `load()` 或 import 来检查。

复用协议、依赖图、插件/能力身份冲突判定；必需依赖缺失/版本不符阻止安装，可选缺失只报告影响，不自动安装/启用其他插件。缺入口、已知缺少的运行闭包、可静态判定的目标系统原生不兼容均阻止；动态导入/本机 ABI 无法靠静态检查完全保证，检查通过仅表示检查项通过，真正激活结果重启后呈现。保留本地加载器对固定启用、嵌入界面及迁移入口的限制，本地来源不借用 bundled/trusted 或提升原生资格。

推荐首期仅新增：同身份同摘要重复确认幂等取既有回执；同 id 不同摘要、覆盖发行插件、能力身份冲突拒绝。升级/替换/卸载待 P3，不能覆盖 active 目录。安装确认显示真实范围、生效方式及 manifest 默认启用意图；重启后的启用仍遵守现有判据，不承诺安装后停用，也不拿易损偏好文件做安全闸。

状态机与副作用：

1. `selecting→inspecting→preview-ready|rejected|cancelled`。取消选择不写事务；开始复制前记录本次受控 staging 的 inspecting 日志，检查完成更新为 preview-ready，不能留下无法归属的临时目录。失败清理本次 staging；候选由用户身份和服务生命周期约束，未确认断开后失效。重启清理已记录的未确认 staging，不自动续装，也不扫描删除无归属隐藏目录。
2. `preview-ready→committing`：确认令牌绑定用户、候选 generation、完整 digest、来源 revision、目录 revision、范围和检查结果。取得安装根独占锁后复核 staging、依赖、身份和目标不存在；变化就要求重新检查。令牌消费结果绑定 operationId，网络重试返回同一事务，不再执行第二次安装；其他用户或旧服务令牌拒绝。
3. 同文件系统发布：先原子写事务 `prepared`，完整复制并同步包字节/相关目录，再单次 rename 到最终目录；持久化事务 `committed` 是逻辑提交点，其后可幂等补投影回执。回执写失败返回“查询安装结果”，不能错误回滚已 committed 的包。单文件原子写不保证目录掉电安全，实现须验证同步和恢复顺序。
4. `committed→installed-awaiting-restart`：不在当前运行热插工具或更改贡献集合；返回回执及状态查询入口。重启调用统一忙碌判断及 S1/S7 重启入口，不自行结束任务。重启后关联 runtime snapshot 的 active/disabled/failed 等，不能用安装成功代替激活成功。
5. rename 前接受取消，`cancelling→cancelled` 清理本次 staging；发布临界区不再接受取消，取消与发布交错返回实际提交结果。离开页面不等于撤销已确认事务，重新进入可查 operationId；不能同时报告取消和安装成功。
6. 未 committed 的失败恢复：若无目标清理 staging；若目标由该事务创建且摘要匹配，移回隐藏隔离位置并记录 rolled-back。不得删除既有包、插件数据或外部改写内容；目标不一致时进入 `recovery-required` 并阻止不确定内容载入。首次新增安装回滚不意味着支持版本降级。

恢复须经既有 `beforeDiscovery` 接缝在本地 manifest 发现/import 前完成。`committed` 且目标摘要一致，补回执；缺失/不一致或事务损坏，不当作空账本正常启动。若无法确定受影响目标，保守暂停本地插件发现并报告恢复问题，发行可信目录仍可按既有机制使用；若能限定目标则隔离目标，其余本地项可继续。恢复与提交共用跨窗口/进程锁，不能让另一个服务在发布未 committed 窗口发现新目录。所有会发现此安装根的组合根都必须遵守该门闩，CLI 兼容见 P4，未接线不能宣布 Wire 完成。

验收：A11 顶层副作用夹具检查时零执行；A12 越界/符号链接/非法路径/超限/协议主版本不兼容拒收；A13 必需与可选依赖、原生资格、身份冲突分别产生正确结果；A14 staging 被改、跨用户、旧 token、依赖或目录 revision 改变不能提交；A15 并发同身份最多一次发布，重试确认回同一事务；A16 每阶段故障/中断重启只见完整提交或回退，无半包执行；A17 发布临界点前后取消结果符合实际；A18 回退不删旧包/数据，外部修改转恢复异常；A19 宿主公开入口安装→重启→发现/失败反馈贯通，已有运行工具集合不变。

### 3.5 来源与发布草稿

来源入口：130→131→133→保存。本地解析只接受明确 HTTPS 定位地址；拒绝控制字符、嵌入凭据及查询令牌/签名等认证信息，不接收密钥。规范化结构身份去重，不以显示名作为唯一身份；显示名来自用户或地址摘要，不说远端已返回名称。预览/保存零 fetch、零 Git、零自动浏览器跳转、零读取密钥，仍 `not-connected`，不产生候选或增加安装数。目录来源管理可重新打开、编辑和删除草稿，删除来源不卸载插件。

状态 `editing→parsing→preview|invalid→saving→saved|save-failed`。取消不落盘，失败保留输入可重试；保存成功须读回同 revision。save/remove 使用 expectedRevision，宿主串行化同用户文档修改并比较版本，不把 DocStore 单次原子写当作 CAS；冲突要求重读。崩溃只恢复最后完整草稿，损坏/未知版本保留原文档、阻止覆盖。关闭未保存编辑若有丢失风险，依赖 S1a 确认浮层；不自行创建另一套弹层管理。

发布入口：集合“准备插件发布”→132→保存。名称、版本、说明来自输入，版本初始为空；未关联包可保存 `not-checked`，不是“检查通过”。关联候选只记录精确 digest 与检查时间，名称/版本与实际清单不符标 invalid，不修改原包；包变化使引用失效。重启后保存的检查引用只是历史事实，若原候选已释放或无法重新验证，当前 validation 回到 not-checked，必须重新选包检查。状态 `editing→validating→saving→saved|failed`；取消/保存失败/崩溃与来源草稿同规则，列表、重新打开、修改、删除均限当前用户。发布状态始终未连接，没有已发布终态、服务编号、下载量或可访问发布链接。

验收：A20 两用户草稿互不可见、换用户旧预览失效；A21 外部预览/保存无网络、无安装、无密钥读取；A22 规范化等价地址去重，恶意凭据链接拒收且日志无泄露；A23 写失败/并发 revision 冲突/未知 schema 不覆盖原文档；A24 重启找回已保存草稿、删除不影响包；A25 未关联包不生成已检查事实，包变化使检查失效，保存不产生发布成功。

## 4. 公共接口及跨切片接线（拟议）

这些是宿主管理面契约，不是插件 peers 方法；不抬插件协议版本，不加入具体插件知识。所有新 RPC 实现为 S5 专责模块，S1 统一注册。

| 接口                                      | 输入→输出、owner 与降级                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 既有 `plugin.list/set-enabled/set-model`  | S5 消费既有契约，不增加另一份启停真相；模型候选依赖 S3                                                                  |
| `plugin.installations.list`               | →实际回执/恢复问题；与运行列表关联，不挪用 `plugin.catalog.read`                                                        |
| `plugin.install.inspect`                  | 经现有目录选择得到的本地源路径→`PluginInstallPreview`；宿主只读冻结检查、支持取消；目标路径永远由宿主决定               |
| `plugin.install.confirm`                  | `{candidateId,generation,confirmationToken}`→operationId/回执；客户端不提交 manifest、digest 替代值或写入目标           |
| `plugin.install.status/cancel`            | 自己的 operationId→阶段/终态；未确认检查取消通过请求信号及候选释放处理，已确认提交按 §3.4 的临界点                      |
| `plugin.sources.preview/list/save/remove` | 本地解析及当前用户草稿；修改带 expectedRevision，外部状态始终未连接                                                     |
| `plugin.publish-drafts.list/save/remove`  | 当前用户草稿，save 回真实 revision；没有发布 RPC                                                                        |
| S1a 集合/设置注册、浮层/控件/token        | S5 导出页面与导航描述，S1 挂载；S5 不改全局 switch/设置导航，不复制 S1a 壳                                              |
| S1 启动/管理 RPC 注册                     | 提供 handler 清单及恢复函数，S1 改 `control.ts/main.ts`；`daemon-plugins.ts` 的恢复接线及 CLI 同根兼容待 P4             |
| S3/S7                                     | 模型候选依赖 S3；背景来自 S7、合成原语来自 S1a；S5 不写模型、外观偏好真相                                               |
| S8/S9                                     | S8 不清理在途安装/staging/恢复账本；如需整理须先通过 S5 专责接口确认。S9 只读脱敏故障摘要，不读取来源私有路径或草稿正文 |

候选/操作查询/取消均验证当前宿主用户，列表公开安装事实不等于可覆盖他人内容。用户身份不得由普通参数任意指定。服务断线只读事实可显示，新安装不可用，不将内存状态补成成功。客户端端口缺席单独说明能力不足，已有列表和设置不受影响。

检查取消需 S1 将控制请求的 AbortSignal 真实传入新 inspect handler；现有 `control.ts` 的注释说明目前只有 `plugin.call` 透传该信号，不能假定注册新方法就已有取消。候选释放及检查 journal 负责清理；确认进入发布临界区后不能因连接关闭把已提交事实改为 cancelled。

## 5. 实现计划（本阶段不执行）

先解决 P1–P4，读 S1a 最终接口后冻结文件及端口。核心行为 Red→Green→Refactor→Wire，测试 import 用 `@/`，中性夹具不点名真实插件；每文件有效代码 ≤500 行，不为静态展示新增镜像测试。

| 顺序/阶段              | 文件计划                                                                                                                                                                                                                                                                            | 可观察验收                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1 Red：纯检查/草稿     | 新增运行时 `test/local-plugin-inspection.test.ts`；宿主 `test/plugin-source-drafts.test.ts`、`test/plugin-publish-drafts.test.ts`                                                                                                                                                   | A10–A14、A20–A25 先因能力缺失失败，检查不执行代码                                                        |
| 2 Green                | 新增 `packages/topos-plugin-runtime/src/local-plugin-inspection.ts`，修改 `src/local-plugin-loader.ts` 委托同一检查、`src/index.ts` 导出；新增宿主 `src/plugin-source-drafts.ts`、`src/plugin-publish-drafts.ts`                                                                    | 公共解析/摘要/资格复用，不改发行暂存或启停算法                                                           |
| 3 Red→Green：事务      | 新增宿主 `test/plugin-installation.test.ts`、`test/plugin-install-recovery.test.ts`；新增 `src/plugin-installation.ts`、`src/plugin-install-store.ts`、`src/plugin-install-recovery.ts`                                                                                             | A14–A18 真实临时文件树及 DocStore、阶段屏障故障注入；不用固定 sleep                                      |
| 4 Refactor             | 修改宿主 `src/plugin-catalog-rpc.ts` 增通用详情投影；新增 `src/plugin-install-rpc.ts`、`src/plugin-source-rpc.ts`、`src/plugin-publish-draft-rpc.ts`                                                                                                                                | 目录/候选 DTO 分开，不泄漏路径/令牌，依赖保留 required/version                                           |
| 5 Wire：宿主           | 扩展 `packages/topos-host/test/plugin-catalog-rpc.test.ts`，新增 `test/plugin-install-rpc.test.ts`；S1 改 `src/control.ts/main.ts`，按 P4 接 `daemon-plugins.ts` 及同根 CLI 恢复                                                                                                    | 从真实注册入口到持久化；证明 beforeDiscovery 前恢复，不能只测孤立函数                                    |
| 6 Green→Refactor：App  | 在 `packages/topos-app/src/features/capabilities/ui/` 新增 §2 组件及局部 CSS；新增 `data/plugin-installation.ts`、`data/plugin-source-drafts.ts`、`model/plugin-collection.ts`；修改既有 `ui/CapabilityPane.tsx`、组合层 `PluginCatalogPane.tsx`、`PluginConfigPage.tsx` 及局部样式 | 单一集合与真实候选流；契约/并发行为测试镜像到 `test/features/capabilities/{data,model}/`，不测文案或颜色 |
| 7 Wire：产品与核心流程 | S5 导出页面，S1 注册集合/设置壳；拟新增 `e2e/features/plugin-local-installation.feature` 及对应步骤，指挥登记核心影响映射                                                                                                                                                           | 安装→恢复→重启→发现/失败反馈；仅受影响 BDD，汇聚后全量由指挥执行                                         |
| 8 验证/回执            | 实施后才写 `slices/s5.md`，不属于本阶段写入                                                                                                                                                                                                                                         | 记录场景、接口、真实命令结果及真机缺口；核心事务做手工变异并逐字节还原，记录失败用例数                   |

上表简称“宿主”文件均相对 `packages/topos-host/`，“运行时”相对 `packages/topos-plugin-runtime/`。新文件名为拟议，实施调整须同步规格，不能静默增加无调用者模块。

预定实施验证命令（本次未执行；最终按实际改动用例调整，不跑包全量测试）：

```sh
pnpm --filter @topos/plugin-runtime exec vitest run test/local-plugin-inspection.test.ts test/local-plugin-loader.test.ts
pnpm --filter @topos/host exec vitest run test/plugin-source-drafts.test.ts test/plugin-publish-drafts.test.ts test/plugin-installation.test.ts test/plugin-install-recovery.test.ts test/plugin-install-rpc.test.ts test/plugin-catalog-rpc.test.ts
pnpm --filter @topos/app exec vitest run test/features/capabilities/model/plugin-collection.test.ts
pnpm --filter @topos/plugin-runtime typecheck
pnpm --filter @topos/plugin-runtime lint
pnpm --filter @topos/host typecheck
pnpm --filter @topos/host lint
pnpm --filter @topos/app typecheck
pnpm --filter @topos/app lint
```

App 如新增 DTO 解析/持久化交互测试，须在相关命令中显式补入；不以单一模型测试代替 A20–A25 的宿主证据。选定相关 BDD 的执行/回执由指挥按最终影响映射安排。

人工与真机：16 场景亮暗、580px 窄窗及超长依赖确认、键盘菜单/焦点/返回；真实目录选择、磁盘满/只读/取消；有任务时不能立即重启；Windows 文件占用/rename 失败、平台路径与原生依赖；93 壁纸、减少透明/动态及原生材质。网页截图不证明原生效果或外部服务可达，未测逐项留回执。

明确不碰：S1 的 `shared/theme/`、`topos-ui/src/shared/`、`app/shell/`、通用 `app/routing/`、`AppSettings.tsx`、`settings-nav.ts`、`WorkspaceRoutes.tsx`、`app-state.ts`，宿主 `control.ts/main.ts` 仅交 owner 接线；S3 模型中心/选择器；S4 技能内容/阅读器；S6 自动化/渠道；S7 `desktop-config.ts`、主题插件、偏好/安全；S8 归档清理；S9 诊断导出。不改 `resolvePluginEnablement`、插件边界守卫、lockfile、依赖或发行策略；没有新证据不改 `workspace-catalog.ts`。CLI 恢复接线先裁决归属，不顺手修改。

## 6. 第一阶段工作限制

本阶段只写本文，不写实施回执，不改产品/设计系统文件；不运行测试、构建、`boundary confirm` 或 `run check`，不 commit/push，不连接外部来源。

已读取规定的 CLAUDE.md、架构/插件边界/测试/设计原则/措辞/主题规范、change 设计/差距分析/Cindy 摘要及上列证据。32 张亮暗场景图及 4 张窄窗图已查看；原型样本成功代码与实际能力分开记录。

首轮因缺 Sumi 依赖导致 task/写入被拦，本次依赖补齐后已成功执行 Sumi task/context；输出提示共享读取回执目录不可写，未改配置处理。未运行 Impeccable context 启动器，采用已指定 v6 视觉依据，不创建额外文件。完成前仅核对文档结构、场景覆盖、路径及本次写入范围；不声称产品安装、恢复或真机行为已验证。

## 7. 待指挥裁决

1. **P1 安装作用域，阻断写入实现**：原型“当前工作区”与现有 `<home>/plugins`、全局启停文档冲突。推荐首期明确为“当前 Topos 数据目录中的全部工作区”，保留现有作用域事实，来源/发布草稿仅当前用户；删除工作区安装选择。若必须用户/工作区隔离，先设计两组合根发现、启停、重名和迁移，不仅加 workspaceId。推荐不等于已获产品裁决。
2. **P2 本地格式，阻断输入实现**：推荐完整预构建目录包、复用现有目录选择、不新增依赖；113 的“发行文件”改为“插件目录”。若必须单文件发行包，请指挥指定可复用格式/库或授权格式工作；先冻结解包边界/限额，不凭空承诺 zip/tgz。
3. **P3 升级/替换/卸载范围**：推荐首期新增安装、同摘要幂等和失败事务回退，同 id 不同摘要拒绝；检查更新说明外部源未连接。若包含替换，先补旧版本保留、停用排空、重启版本选择及批准变更规格，不能直接覆盖 active 包；此推荐不删除新增安装失败回滚。
4. **P4 恢复接线归属与 CLI 兼容，阻断 Wire**：推荐 S5 拥有恢复模块，允许在 `daemon-plugins.ts` 经既有 `beforeDiscovery` 接入，`control.ts/main.ts` 仍由 S1 注册；另由指挥指定 CLI 同安装根的恢复 owner。若全部交 S1，S5 提供函数/故障用例，S1 证明所有发现者先恢复后发现。未处理同根 CLI 的发布并发窗口前，不能只凭桌面 RPC 宣布安装事务安全。
