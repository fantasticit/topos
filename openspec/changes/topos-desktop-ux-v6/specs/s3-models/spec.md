# S3：模型来源、参数、模型组与配置交换

2026-11-26。阶段一规格草案，供指挥审阅；不是产品能力已实现的声明。覆盖 C02、C02a、C03、C22（仅托管来源），共 **4 项能力、25 个场景**。本阶段只写本文，不改产品、类型、依赖或其他文件，不运行测试、构建、`boundary confirm`、`run check`，不提交或推送。下文新增结构、方法、组件均为提案；末节未裁决项不得在实现中自行拍板。

## 1. 依据、现状与边界

### 1.1 设计依据与取证范围

- 本 change 的 `design.md` 为范围及口径依据，`gap-analysis.md` §3、§4 为能力和文件所有权依据；差距分析里旧的预算建议服从 design 的 token 口径。本片不实现托管配额、金额、预算、远程授权或共享服务。
- 设计包 D：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。清单为 `D/assets/v6/routes.csv`；已逐一目视对照本文 25 个场景的 `frames/light-NNN.png`、`dark-NNN.png`，另对照 `narrow-{light,dark}-{03,04,14}.png`。窄窗映射由 `capture-data.js` 确认，分别为模型管理、添加来源、托管来源，不能把窄窗编号当场景 id。
- 字段与交互依据 `D/assets/v6/{models,settings,settings-dialogs,ux6-models,ux6-dialogs,ux6-controller}.js`；样式核对 `design.css`、`ux6.css`、`meyli.css`。原型里的来源、模型、余额、数量、时间、链接及模式均不是产品默认数据。`provider=local/managed`、`mode=daily` 是评审状态，不是生产身份。
- 已读 `CLAUDE.md`、架构、插件边界、测试、UX 原则、产品措辞和主题规则。沿用 `sumi-develop`、`impeccable` 的先约束后设计流程。依赖补装后已运行 Sumi task、指定 rubric 原文选择、目标路径 context；命令提示共享状态读取回执未记录，不把命令返回 0 宣称为治理检查通过。已运行 Impeccable context，读取既有 design；不另建 PRODUCT.md 或改设计体系。
- 依赖 S1a 的 token、设置壳注册、集合壳、控件、浮层、任务壳挂载点、背景合成原语。具体签名等 `slices/s1-interfaces.md` 合入后适配，不在本片设计替代品。本次 worktree 尚无该接口文档。

### 1.2 Topos 代码事实

以下路径相对仓库根；源码证据只能证明现状，不代表运行验收。

| 证据                                                                                                                                                                               | 已确认的事实                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-core/src/composition/model-profiles.ts`                                                                                                                            | 有渠道、档案、默认模型、bindings、兼容性和删除影响。凭据在渠道层，档案引用 channelId；purpose 开放。当前渠道协议仅 `openai-compatible` / `local-client`。                                                 |
| `packages/topos-core/src/composition/system-config.ts`                                                                                                                             | 版本 2 的 `<home>/config.json` 保存模型和凭据，CLI/桌面共用；`mutateSystemConfig` 是统一读改写临界区，调用 DocStore 原子写。模型目录并未按当前用户分库存储；extensions 是插件配置口袋，不能随意占用。     |
| `packages/topos-host/src/{model-doc,model-rpc,model-references}.ts`                                                                                                                | 有来源/档案 CRUD、批量建档、默认选择；认证目的地变化须重新提供或清除密钥；用途变化核对不兼容引用。列表不返回密钥原文。现有引用影响未覆盖模型组。                                                          |
| `packages/topos-host/src/{model-catalog-rpc,local-model-provider}.ts`                                                                                                              | 有目录、资料库、本机客户端接入；本机客户端适配会执行 CLI，不能拿它代替静态配置扫描；后台模型校验排除 local-client。                                                                                       |
| `packages/topos-host/src/{session-submit-rpc,input-idempotency,thinking-snapshot,run-driver}.ts`                                                                                   | 提交可点名 `modelProfileId` 和 `thinkingValue`，不改全局默认；输入幂等合并后固定模型 ID 与思考快照，重投复用。不是完整档案不可变快照；run-driver 仍解析档案。队列尚未派发时 `user.message` 可能未落日志。 |
| `packages/topos-ui/src/features/models/ui/ComposerModel.tsx`                                                                                                                       | 选择器按 channelId 分组、筛兼容对话模型；onSelect 参数为 profileId，支持 placement/maxHeight；app 同名文件是转导出。                                                                                      |
| `packages/topos-app/src/features/models/model/model-purpose-options.ts`                                                                                                            | 用途来自核心及贡献声明，另有当前无消费者的类型。识别出模型类型不等于功能可用。                                                                                                                            |
| `packages/topos-host/src/plugin-model-slots.ts`；`packages/topos-plugin-node-api/src/model-binding-access.ts`；`packages/topos-plugin-runtime/src/owner-auxiliary-model-access.ts` | 槽从 manifest 投影；辅助访问受 owner allowlist 约束，凭据不进插件共享口袋；已有 completePrompt/embedding/bind 端口。                                                                                      |
| `packages/topos-plugin-memory/src/{model-slots,proposal-owner}.ts`                                                                                                                 | 有插件自有整理用途的真实 `auxiliaryModels.completePrompt` 消费者。它不是平台通用「内容归纳」服务；平台不得复制其名称、槽键或业务。                                                                        |
| `packages/topos-core/src/scope/home.ts`                                                                                                                                            | 已有 `userDocKey`、`userDataDocKey` 和用户/工作区 dataDir；插件只经公开原语访问自己的存储。                                                                                                               |

没有确认现成模型组、配置交换事务或宿主标题生成调用者。全仓 package.json 的依赖检索未发现声明 TOML/JSONC 解析依赖；不能借用 node_modules 中偶然存在的传递依赖。`completePrompt` 的现有返回值是 string，不足以推断 token 用量。

### 1.3 Cindy 对标证据

R 表示只读 `/tmp/topos-cindy-ux-reference/apps/desktop/src/`；另参考本 change 的 `cindy-capability-research.md` §9。以下均核对过源码，未把摘要扩写为未经核实的事实。

| 证据                                                                                           | 机制与 Topos 取舍                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `R/shared/modelGroups.ts`、`R/main/model-groups/{pick,store,sessionStart}.ts`                  | 组引用已连接来源，不存凭据，默认空；纯策略返回 trace，rotate 读上次采用项，weighted 用平滑加权轮转。dryRun 不推进，实际派发才提交。本轮仅对标图稿的 order/rotate/weighted，不引入配额/价格策略、跨设备及自动故障接替。 |
| `R/shared/providerOrder.ts`                                                                    | 持久化覆盖顺序而非目录快照，新增来源按目录顺序追加。Topos 以 channelId 排连接，不按品牌合并。                                                                                                                          |
| `R/main/provider-import/providerImport.ts`、`R/shared/providerImport.ts`                       | 宿主内存草稿、10 分钟过期、脱敏预览、作用域代际检查、确认中互斥、确认前重算目标、成功释放秘密、取消删除；本机原文件变化须重扫。只借鉴边界，不默认兼容 Cindy 格式。                                                     |
| `R/main/provider-import/local/sources.ts`                                                      | 静态读取 JSON/TOML 等配置，含 Claude Code/Codex/OpenCode 适配；不执行 CLI/helper，不将动态凭据当静态密钥。Cindy 协议支持面比 Topos 大，不能静默把协议改名导入。                                                        |
| `R/shared/auxiliaryModelSettings.ts`、`R/main/utility-model/resolveAuxiliaryModelChainCore.ts` | 宿主拥有短文本辅助链，自定义为空时采用自动链，解析捕获配置快照。与图稿「标题/归纳分用途绑定」不完全同形；Topos 保留用途 owner，不搬品牌默认链。                                                                        |

## 2. 场景清单与图稿偏离

图稿均为 `D/assets/v6/frames/{light,dark}-NNN.png`。组件名是拟议落点；已有文件沿用，新增组件在 S3 的 models 子树。

| id  | 页面/组件与真实入口                                  | 与 v6 图稿的偏离及理由                                                                                                    |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 9   | `ComposerModel`，S2 输入器挂载                       | 保留搜索、分类、来源、模型组；只列满足调用方 requirements 的模型，非对话模型不混入对话选择。                              |
| 10  | 选择器 `ModelParameterPopover`                       | 只改当前任务推理选择；档位来自真实 thinking 支持，不固定低中高。收藏星标无本轮契约，移除。                                |
| 14  | `ModelCenter` / `provider-pane.tsx`                  | 真实来源两栏和计数；不预建样本来源、不把配置存在说成已连接、不把共享目录说成工作区专属。远程调用仅不可用说明。            |
| 15  | `model-library.tsx` 分类和分组                       | 厂商展示分组、用途筛选、模型组分开；推理筛选读 thinking 能力，不新建「推理」执行用途；图像输入读模态。                    |
| 16  | `model-detail-drawer.tsx` / `model-profile-form.tsx` | 参数来自真实档案/资料；地址认证始终归渠道，无「关闭继承」开关。工具支持未知时不造可用开关；恢复使用真实快照，无样本默认。 |
| 17  | `model-add-dialog.tsx` 来源选择步                    | 只列真实支持的适配方式；图中品牌不代表已支持其原生协议。                                                                  |
| 18  | `provider-editor.tsx` 自定义连接                     | 无样本地址、密钥和已选数量；保存、获取目录、测试连接相互独立，联网动作返回真实结果。                                      |
| 19  | `model-pick-step.tsx` 目录选择                       | 使用真实目录及资料快照；保留搜索/批量选择；目录失败与空结果分开。                                                         |
| 20  | 手动模型表单                                         | 未识别用途须明确选择，不凭 ID 猜能力；尚无默认时显式指定兼容对话模型，不暗选第一项。                                      |
| 21  | 新 `ModelGroupsPage`                                 | 默认无模式/无最近选择；显示创建入口，关系概览仅投影真实配置和实际采用记录。                                               |
| 22  | 新 `ModelGroupEditor`                                | 三策略接通才可执行；weighted 增权重输入；每轮边界待 Q2。预览不联网、不推进游标。                                          |
| 23  | 新 `AuxiliaryModelsPage`                             | 标题待宿主消费者接线；归纳由真实 owner 声明，不固定平台插件用途行。无调用者显示未提供。                                   |
| 90  | 壁纸下模型选择器                                     | 依赖 S1a 浮层/背景原语，保持实底可读；媒体生命周期属 S7。                                                                 |
| 91  | 壁纸下来源表单                                       | 同 18；依赖 S1a 模态、主题、背景原语，不复制合成逻辑。                                                                    |
| 103 | 模型删除确认                                         | 泛化「对象」替换为实际名称和默认/槽/组/会话影响，不删历史。                                                               |
| 104 | 来源删除确认                                         | 展示档案、凭据和引用影响；不承诺找回已删密钥。                                                                            |
| 105 | 模式删除确认                                         | 只删组配置，保留模型和渠道及历史决策；已有任务按 C02 处理。                                                               |
| 114 | 新 `ModelImportDialog`                               | 文件→校验→脱敏预览→确认→事务；预览不等于导入完成。                                                                        |
| 115 | 新 `ModelExportDialog`                               | 导出真实选择范围，排除密钥；实际写成后才成功，无「设计示例」文案。                                                        |
| 119 | 来源错误态                                           | 移除与错误并存的「已连接」；保留旧目录并标明不是本次结果，提供编辑/重试。                                                 |
| 120 | 无搜索结果态                                         | 保留筛选条件及清除动作；与无来源、无档案、加载失败区别呈现。                                                              |
| 135 | 新 `ManagedSourceUnavailable`                        | 按 design 外部服务边界删除金额、预算、样本模型、已连接/授权；仅未连接说明及本机配置入口。                                 |
| 136 | 来源排序模式                                         | 仅真实连接可排序；不为复现托管背景插入虚假渠道。                                                                          |
| 137 | 新链接输入及导入预览                                 | 版本化自包含链接在宿主解析，不抓远端网页；不产生授权/共享许可，背景使用真实来源或空态。                                   |
| 138 | 新本机配置扫描/预览                                  | 真实支持格式及 missing/unsupported/read-error 状态，不复用样本两项，不将未测试凭据称为已验证。                            |

公共 UX：依赖 S1a 设置壳、集合壳、控件、浮层原语。窄窗来源栏上移、操作换行、正文独立滚动、确认操作可达。参数面在空间不足时改为单面前进/返回，保留查询和当前行；这比原型只调整参数面位置更明确，实施前需补该窄窗事前图。Esc 只关最上层，焦点还给触发控件，Tab 不进入背景。只消费 S1a token，减少透明恢复实底，减少动态改用静态形状与层级。新增预览、过期、冲突、事务失败态在界面实现前补图稿及三帧/减少动态版本；本文不冒充这些图已存在。

## 3. 公共数据、作用域与接口提案

### 3.1 身份与选择器

- 来源身份为 `channelId`，模型身份为 `profileId`；`providerId` 是适配器/预设分类，不能代替连接身份，远端模型 ID 不能代替本地档案 ID。同品牌不同端点、同端点不同凭据的连接须可区分。
- 无凭据 DTO：`ModelSourceSummary {channelId,displayName,protocol,providerId?,availability,reasonCode?}`。availability 为 `configured | missing-credential | unsupported | unavailable`，探测结果另分 `not-tested | testing | succeeded | failed | cancelled`，附真实时间；configured 不等于连接成功。
- `ModelSelection = {kind:'profile',profileId,thinkingValue?} | {kind:'group',groupId}`。选择器输入 requirements、selection、无凭据来源/档案/组、placement/maxHeight；输出 `onChange(selection)`、`onConfigure(target)`。默认只支持档案，支持组的调用方显式开启；存量 `ComposerModel` 保留 profileId 回调适配，不把 groupId 塞进旧 onSelect。
- 配置导航 target 仅允许来源/档案/组身份，不接受任意 URL。S2 用于任务，S7 用于用途筛选，S9 用于来源过滤。插件通过既有公开 UI/API 面消费，禁止深引 app 或 `@topos/ui/features/**` 内部；公开导出如需增加由 S1 协调。

### 3.2 持久化与作用域

1. 渠道、档案、凭据、全局默认及既有 bindings 留在共享 `config.json`，经 `mutateModelDoc → mutateSystemConfig` 更新，不迁移、不另存凭据副本。是否本轮用户隔离见 Q1；界面不得宣称其为当前工作区专属。
2. 新用户显示/组文档建议 `userDocKey(userId,'model-settings.json')`，JSON `{version:1,revision,sourceOrder:channelId[],hiddenProfileIds:profileId[],grouping:'provider'|'purpose',groups:ModelGroup[]}`，宿主独占读写。统一用文档键的 `runExclusive`；后端无跨进程锁时沿用单写者约束，不宣称分布式事务。不改 S7 desktop-config。
3. 新组状态建议 `userDocKey(userId,'model-group-state.json')`，版本化存游标、加权分值、已采用输入决策及按用户/工作区/会话索引的绑定。宿主负责布局；UI 不拼路径，插件只经公开作用域/dataDir 访问自己的数据。
4. 上述新文档缺席取真实空态；未知主版本只读拒写，损坏保留原字节并报恢复入口，不能用空值覆盖。临时写失败保留旧文档；删除失效展示引用可惰性清理，但不静默清有效组/绑定。
5. 交换 v1 只含渠道/档案，不含组、偏好、默认选择、槽绑定、会话或插件 extensions。导入一次系统配置写即可提交，不引入跨文档导入事务。新组写入与会话事件不是原子事务，恢复规则见 C02。
6. 导入秘密草稿仅宿主内存，归属 `{userId,hostGeneration,draftId}`，10 分钟 TTL。UI 只收脱敏预览；关闭、切用户、过期或宿主代际变化即失效，不跨崩溃恢复秘密。

### 3.3 切片接口

| 使用方        | S3 提供/请求的接口                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1a/S1b       | 导出页面组件、页面描述、模型 handler 和 method 清单；S1 拥有设置/路由/宿主及原生登记。具体挂载签名等待 s1-interfaces，不另造壳。                        |
| S2            | ModelSelection 与选择器；宿主内部 `prepareSelection/commitSelection` 提案；单模型继续 profileId/thinkingValue。请求 S2 提供标题的 revision 保护写端口。 |
| S7            | requirements 筛选及无凭据目录；仅真实转写提供方声明需求后列候选，不能用模型类型反向创建转写能力。                                                       |
| S9            | channelId/profileId 的身份投影及组实际选择；历史保留已删除来源身份，不按名称合并。用量记实际模型，未知 token 不填 0。                                   |
| S5/用途 owner | 插件槽维持 manifest + `plugin.set-model` + owner-bound 端口；S3 可列声明或导航，不写私有配置，不绕过 peers。                                            |

拟增宿主管理方法：`model.presentation.get/update`、`model.group.list/upsert/remove/preview`、`model.exchange.preview/confirm/cancel/export`、`model.local-import.scan`、`model.auxiliary.list/set`。它们尚未注册，审阅后冻结。参数中的用户/工作区身份由宿主授权上下文确定，不信任前端 query。错误响应含稳定原因码、可执行恢复动作、脱敏上下文，不泄漏内部异常或密钥。

## 4. C02：模型组与实际选择

### 4.1 数据、owner、作用域

宿主拥有组配置、策略、预览和实际决策；core 仍消费具体模型，不新增三策略分支。拟议 `ModelGroup {id,name,revision,strategy:'order'|'rotate'|'weighted',members:{profileId,enabled,weight?}[],thinkingValue?,reselection:'session'|'input'}`。id 宿主生成，同用户名称唯一、非空；成员按 profileId 去重，不嵌套组。建议限 32 组、每组 16 项、名称 40 字符、weight 为 1–1000 正整数且默认 1；这是本片提案，不是 Topos 现有常量。

组配置和游标在用户层；选组绑定在会话层；具体选择在输入/运行层。决策拟为 `{decisionId,inputId,userId,workspaceId,sessionId,groupId,groupRevision,profileId,channelId,strategy,thinkingValue?,trace,phase}`，无凭据、无输入正文。游标按用户×组推进，最近选择只读真实采用记录。

### 4.2 入口与规则

链路：设置建组/编辑→保存→选择器选组→S2 提交→宿主解析→具体模型/参数快照→队列/运行→选择留痕。「试一下」走同一策略函数 dryRun，不发网络请求、不改变状态。

合格成员要求 enabled、档案/渠道存在、凭据满足、符合本次 requirements、执行通道支持。隐藏只是显示偏好，显式加入组的隐藏模型仍可执行。未测试不等于离线/在线；实际调用失败返回错误，不静默换来源重发。

- order：取第一个合格成员，不逐一发请求测试，不自动故障接替。
- rotate：从上次实际采用项之后找合格成员，到尾回绕；预览和准入前取消不推进。
- weighted：平滑加权轮转，参与成员分值各加权重，取最高（平局按列表），选中项减总权重；实际采用才更新。新增项从 0 起、删除项清分值；策略/权重变更重置组游标并抬 revision。
- thinking：组覆盖仅在模型支持时应用，否则沿用档案默认并给降级原因；运行中不切参数。
- session：首次采用后会话固定模型。input：每条新用户输入重选；排队、工具循环、审批恢复、网络重试不重选。「每轮」解释待 Q2，不能自行理解成每次内部模型请求。

### 4.3 状态、失败、取消、崩溃恢复

配置：`empty → editing → validating → saving → saved`，错误回 editing 保留草稿，取消不写。预览：`idle → resolving → routed | missing | unavailable`。空组可保存编辑草稿，不能作为新任务有效选择。

提交：`unresolved → prepared → accepted → dispatched → settled`。prepare 不推进。建议准入时以 inputId 为幂等键，在组状态锁内一次持久化实际选择和游标；accepted 后算一次采用，之后取消/失败不回退，避免并发任务复用游标。此提交点不同于 Cindy 派发提交，待 Q2 明确。

先持久化 accepted 决策，再将同 inputId/模型交现有提交链；重启对照会话输入事实：已有输入不重提、不重算；尚无输入事实的 accepted 记录标中断，不自动补发，显式同 inputId 恢复复用原决策。现有队列阶段日志判据不足，必须补恢复证据后才宣称跨崩溃不重复执行，不能只写两个文档就称原子。

现状只固定模型 ID/思考。新增组选用应固定可复核的非秘密模型/参数快照（模型、渠道身份、端点/认证边界版本、defaults、thinking、用途/模态及所用运行字段）；凭据仍仅宿主解析。端点/凭据边界已变或档案删除时明确阻断，不自动转投其他连接。是否将完整快照纳入共享输入类型需 Q2 分配；在此之前不能保证所有高级参数对排队输入不变。

删除组不取消已运行请求、不删除模型。固定会话保留具体选择；后续必须重选的输入遇组缺失要求重新选择，保留输入，不悄悄退全局默认。删除档案/来源先展示组影响；保留缺失组成员供修复，解析跳过并给原因，全部不可用返回 unavailable。用户明确改单模型才解除组绑定。

缺席降级：无组显示创建空态，策略/提交端口未接线不提供可执行组选择。S3 提供独立策略/决策模块；共享提交文件须指挥分配后接，不以前端预选模拟运行支持。若需要公开事件，先定领域无关形状和协议次版本，不能挪用无关字段。

### 4.4 验收用例

1. 从真实设置与公开宿主提交选组，传输替身收到预期模型和参数，其他来源零请求；预览与采用读同一解析规则。
2. 连续预览不影响下次 rotate/weighted；轮转及 3:1 加权的确定序列/长期计数、平局顺序能区分随机或恒选第一项。
3. 两会话并发、同 inputId 重交、accepted 前后取消、排队重投分别核对游标和请求次数，用户/会话间不串状态。
4. 全部缺失/禁用/不兼容时无请求且保留输入；单项缺失给 trace；隐藏不使明确组引用失效。
5. 删除/编辑组及成员不改变已受理快照；认证边界变化明确阻断；session/input 两种策略分别验证。
6. 决策持久化、队列保存、用户事件落地的各边界注入进程中断，恢复不双发、不重复推进、不造最近记录；未覆盖窗口如实记录。
7. 去掉 dryRun、幂等或兼容保护做定向变异，相关行为用例必须失败，记录失败数并逐字节还原。

## 5. C02a：排序、可见性、来源参数与配置交换

### 5.1 显示偏好与来源管理

宿主拥有 sourceOrder/hiddenProfileIds，格式/位置见 §3.2。来源覆盖顺序去重，失效 ID 忽略，新来源按目录次序追加；拖拽与上移/下移键盘操作等价。排序不改变默认、绑定或组优先级，不通过重排配置文件条目来实现。

隐藏只影响新交互选择，设置的全部/隐藏筛选仍可管理；现有默认、会话、绑定、组不解除、不清凭据。当前选中项隐藏后仍显示名称并允许改选。保存失败回滚展示、保留编辑草稿；revision 冲突刷新后重试，不能覆盖别人改动。

档案高级参数走既有 profile.update；知识快照与运行字段分开。任务参数只走任务选择/提交，不调用 profile.update/model.select。获取目录/测试以 operationId 隔离迟到结果；取消传 AbortSignal，底层不可中止时至少令旧结果失效，不能覆盖已关闭/已改端点表单。目录/健康成功不等于模型生成成功。

删除前预览影响，写锁内复核；影响变化重新确认。沿用默认/binding 清理语义，补组影响与会话缺失提示；跨用户组不枚举修改，后续该用户读取时显示缺失成员。渠道连同其档案/凭据在一次系统配置变更落盘，不逐项半删除，不改历史事件，不中断已发请求。

### 5.2 文件/链接格式与导出

交换 JSON 提案：`{format:'topos-model-config',version:{major:1,minor:0},channels:[{exportId,displayName,protocol,providerId?,baseUrl,auth}],profiles:[{exportId,channelRef,displayName,remoteModelId,purpose,inputModalities,outputModalities,defaults,thinking?,contextWindow?,rpmLimit?,usageScope?}],credentials?:{[channelRef]:string}}`。exportId/channelRef 仅文件内引用，导入映射新真实 ID；不接内部路径、运行身份或任意 extensions。未知主版本拒收，次版本只忽略明确非必需字段；未知协议/必需语义不能静默丢掉后导入。

建议文件上限 4 MiB、50 来源、总计 10000 档案；链接 32 KiB、解码正文 24 KiB。限界是提案，借鉴 Cindy 但不是其协议。超限整体拒收，不截断成功。字段沿用模型校验，额外拒绝端点 userinfo、query、fragment，防止把认证夹在地址导出；仅 HTTP(S)，不执行脚本或解析文件路径。

115 默认排除秘密，建议本轮无含密钥导出开关（Q4）。公开链接永不含 credentials。可选导出模型清单/参数，保留必要渠道引用；省略参数时仍保留用途/模态等有效结构。排除 channelSecrets、knowledge、extensions、默认、bindings 及整份系统配置。目标走已有文件保存桥接，取消无产物，同名先确认且默认不覆盖；临时写完后原子完成，失败清临时文件并保留原目标。只有写成或剪贴板成功才返回实际回执。

137 推荐 `topos://provider/import?v=1&data=<base64url(JSON)>`，scheme 待 Q4；只做粘贴输入→宿主严格匹配 host/path、单值版本/参数、编码与限界，不抓 HTTP 分享网页、不执行外部协议。本轮不注册 OS deep-link。链接是配置草稿，不是远程许可，不能恢复共享授权。

### 5.3 导入状态、确认事务、去重与恢复

114 文件选择 / 137 粘贴 / 138 本机扫描 → 宿主解析 → 脱敏预览 → 选来源及模型 → 明确确认 → `mutateSystemConfig` 锁内校验并一次写 → 重读列表。导入和预览不请求目录、不发认证/生成；联网获取须用户另触发。

草稿 DTO：`{draftId,expiresAt,revision,items:[{itemId,sourceLabel,protocol,safeEndpoint,hasCredential,profileCount,action:'create'|'skip'|'needs-input'|'unsupported',issues:reasonCode[]}],defaultRequired}`；秘密只在宿主。状态 `reading → invalid | preview → confirming → committed | conflict | failed`，另有 cancelled/expired。取消/过期释放秘密；confirming 拒第二次提交，不能虚报取消成功；已提交重复确认返回同一次结果，短期幂等回执不含秘密。

去重在宿主比较协议、规范端点、认证方式、秘密等价性及档案内容，不按名称/品牌/远端 ID 合并。完全等价 skip；同名异内容要求改名/独立副本，不覆盖；同端点异凭据保持独立。v1 不做批量更新现有连接，以免目的地变化复用旧秘密；可转现有编辑入口单独确认。预览冻结输入摘要/目标版本，确认锁内重比，变化返回 conflict；保持工作区登记、其他模型与插件口袋。

输入文件 credentials 如接收须单独确认；缺凭据 bearer 连接可存待补配置，不可当可用默认。尚无默认而导入可用对话模型时显式选默认，保持既有建档规则；已有默认、绑定不改。整批非法或写失败零部分写入，不留半渠道/半档案。崩溃后只有旧/新完整系统配置，秘密草稿丢弃；重导前重新预览去重，不自动恢复提交。

### 5.4 本机应用导入的读取白名单

宿主只读当前 OS 用户静态 API 配置，插件不跨应用读文件。支持格式不等于支持应用全部协议；结果区分未发现、无静态配置、需补信息、协议不支持、无权限、损坏、已存在。建议首期表如下，解析器/协议覆盖待 Q3。

| 应用/格式           | 允许读取及提取                                                                                                               | 明确降级                                                                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code JSON    | `.claude/settings.json` 或可信显式配置根的同名文件；静态 env 地址、key/token、明确模型映射                                   | 当前原生 messages 协议不能直接导入 Topos 渠道，标 unsupported。无 CLI/helper、会话、系统钥匙串或 OAuth 读取。                                      |
| Codex TOML+JSON     | `.codex/config.toml`、`auth.json` 或可信 CODEX_HOME；model_providers/profiles 的静态端点、wire_api、模型；只接受静态 API key | responses 不改名为兼容协议；动态 env key/认证命令/OAuth、外部 model_catalog_json 不展开。无已声明 TOML 解析器时 unsupported-format，不用正则冒充。 |
| OpenCode JSON/JSONC | 当前用户配置根的 `opencode/opencode.json` 或 `.jsonc`，数据根的 `opencode/auth.json`；静态 options/API 字段与显式模型        | 仅无损映射 openai-compatible 的路由；`{env:…}`/`{file:…}` 不展开。JSONC 无解析器则 unsupported-format，不剥注释猜读。                              |

根目录只能由可信宿主环境解析或用户选择；渲染端不能传任意路径要求宿主读取。不扫安装目录、项目目录、其他用户家目录；每文件限 4 MiB，只读普通文件，拒绝未授权符号链接逃逸。记录文件身份/摘要，确认时重读同一白名单路径，变化要求重扫。密钥不进日志、异常、DOM、剪贴板、公开指纹；UI 新填密钥仅单向送宿主。目的地/认证改变时清旧凭据并重新确认。

不导入 SQLite 应用、订阅账号和客户端执行配置；已有 local-client 接入仍独立，不以启动 CLI 证明静态扫描完成。无候选仍保留手动配置、文件导入路径。

### 5.5 验收用例

1. 重排/新增/删除来源、重启读回保持覆盖顺序；排序不改默认/绑定/组策略。
2. 隐藏后新选择器不列项，已有默认/槽/组/会话仍可解析；恢复显示不需重新认证。
3. 任务改参数只影响对应提交；高级档案参数与排队快照按 Q2 明确验收，不把思考快照外推为完整快照。
4. 取消删除/写失败零删除，过期影响确认被拒；渠道移除不动其他来源/历史。
5. 导出→在隔离空存储导入，字段及引用重映射正确；导出字节没有测试秘密、无关配置，默认/绑定不暗改。
6. 未确认/取消/过期/切用户/宿主重启/重复确认核对写入次数及秘密边界；版本/超限/批次中间项错误均无半成品。
7. 完全重复、同名异端点、同端点异凭据、同品牌多连接分别得到正确决策；预览后改目标/原文件确认冲突。
8. 只读替身确认仅访问白名单，网络/进程零调用；动态凭据、协议不支持、权限拒绝、符号链接逃逸、坏 TOML/JSONC 不伪造成功。
9. 文件保存取消/同名/磁盘失败保留旧文件；换端点/取消后目录迟到响应不覆盖新草稿。
10. 对确认校验、秘密过滤、摘要检查、原子批次分别做定向变异，验证断言有区分力。

## 6. C03：辅助用途绑定

### 6.1 数据、owner、作用域与存储

用途由真实调用者拥有，平台不硬编码插件用途表。建议宿主自有 `title-generation`；插件用途沿用 manifest modelSlots 与 owner-bound 辅助端口。无凭据投影 `AuxiliaryPurposeView {key,title,ownerKind:'host'|'contribution',requirements,availability,selection,canFollowMain,configurationTarget}`；selection 为 `{kind:'follow-main'} | {kind:'profile',profileId}`，本轮不选组。

宿主标题绑定建议 models.bindings 中独立平台键；插件绑定仍走现有 owner 校验，不由新方法绕过。既有 binding 为本机共享配置，是否用户隔离见 Q1。插件私有偏好/输出保留在自己的公开作用域/dataDir，不搬到平台。每次调用捕获 user/workspace/session/run、实际模型、配置 revision，不向其他作用域回写。

缺绑定表示跟随仅对声明允许的宿主用途成立；插件缺绑定保持原降级，不一概回主模型。自动标题启用偏好另存用户 model-settings（新增 `titleGenerationEnabled:false`），不以空 bindings 偷偷表示已授权自动发请求；默认开关及触发见 Q5。

### 6.2 真实入口、状态与失败恢复

- 23 宿主标题行必须 Wire 到 S2 任务标题元数据：建议首次成功回答后读取已记录首轮内容，用无工具文本端口生成，再调 S2 拟议 `setGeneratedTitle({sessionId,expectedTitleRevision,title})`。写端口未提供时不可保存无人读取的假绑定，显示未提供。
- 模型输入（包括宿主标题提示词）必须有可重建的持久事实，不能只在投影临时拼；输出只能写标题元数据，不重写首条用户事件。该辅助调用记录的领域无关契约须与 S9 冻结，不能把任意内容塞主对话充数。
- 手动命名优先；请求中途改名、归档、切用户或配置代际失效时拒绝迟到结果。失败保留现有标题/正文，不阻断主任务、不无限重试。
- 内容归纳只投影真实用途 owner 的声明/配置入口；已有插件整理业务继续其 owner 链，S3 不接管。缺通用归纳 owner 给未提供状态，无样本绑定。S5 持有 PluginModelSection，不属 S3 直接改动。
- follow-main 指所属任务实际模型，不是每次读取全局默认；local-client 或无 completePrompt 则 unavailable，不启动 CLI、不静默换模型。其他插件未声明该回退就不得替其启用。

配置态 `unprovided | unbound | inherited | bound | incompatible | unavailable`；调用态 `idle → running → completed | failed | cancelled | stale`。保存只验证存在、兼容、后台通道，不算连通性测试。改绑只影响下一次调用。AbortSignal 传到底层，取消/owner 关闭后结果不再写入；崩溃重启不自动重发，保留既有结果，可显式重试。

用量归属于原用户/工作区/会话/用途，记实际 channelId/profileId 与调用标识；有适配器真实 usage 才记 token。现有 string completion 不能凭空出 usage，需 S9 冻结返回值或旁路事实接口；缺记录标未知/未记录，不填 0，不伪造金额或供应商回执。

### 6.3 验收用例

1. 改绑后从真实用途入口发请求，传输替身收到目标模型；保存成功但零消费者不能算 Wire。
2. follow-main 与任务实际模型一致，全局默认不同/任务改选/队列快照各自隔离；local-client 不启动后台进程。
3. owner 缺席、槽未声明、非 owner 访问、无凭据/不兼容均 fail closed；平台无具体插件分支。
4. 手动命名与生成竞争保留用户标题；取消/失败/崩溃不改正文、不跨会话回写；提示词可重建。
5. 改绑不变进行中调用；实际 usage 记正确来源，缺 usage 不伪造。变异 owner allowlist、revision、作用域保护应使相应用例失败。

## 7. C22：托管来源未连接态

宿主拥有能力状态，UI 消费拟议 `ManagedSourceState {status:'not-connected',reason:'service-unavailable',quota:null,models:[],canAuthorize:false,canShare:false}`。不向 ModelChannel 塞假托管连接；来源页有独立说明入口，空配置也能查看 135，136 仅排序真实渠道。

本轮不持久化账户、配额、远程许可、托管凭据；未来有本机草稿再另定 owner/格式，不先制造空账户。状态保持 not-connected，重启/本地刷新不能转成功；关闭仅取消本地读取。读取失败报本机问题，不能伪造认证/计费结果。无服务时没有授权/配额/预算动作；远程调用显示不可用原因，不摆可切但无效果开关。真实本机用量导航可交 S9，不能称托管配额。

服务缺席不影响普通来源 CRUD/排序/静态导入。占位不能被 submit、加入组或导出为有效连接。验收覆盖：空配置打开零网络/伪模型，重启仍未连接，占位不可执行，普通来源独立可用，无授权请求或密钥外发；视觉单独核对亮暗/窄窗，不用文案/颜色断言能力。

## 8. 实现计划与文件所有权

以下是下一阶段计划，本阶段未执行。每步按 Red→Green→Refactor→Wire，只有核心数据/协议/作用域行为补有区分力测试；静态 UI 不写文案/CSS 单测。测试路径镜像 src，import 用 `@/`；新文件 kebab-case，React 组件除外，单文件有效代码不超 500 行。

| 顺序 | 有序任务                                                                                                      | 拟改/新增文件（相对 packages，+ 为新增）                                                                                                                                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Red 锁身份/用途筛选/局部选择行为；Green 定 DTO；Refactor 保留旧回调适配；Wire 交 S2/S7/S9                     | `topos-ui/src/features/models/{ui/ComposerModel.tsx,+model/model-selection.ts,+ui/ModelParameterPopover.tsx}`；`topos-app/src/features/models/{index.ts,data/models-parse.ts,application/use-default-model-selection.ts}`；公共 model-listings/导出由 S1 协调     |
| 2    | Red 隐藏不撤引用、覆盖排序、并发冲突；Green 用户文档；Refactor 共用写锁；Wire 来源页和选择器                  | `topos-host/src/+model-presentation.ts`、`+model-presentation-rpc.ts`、对应 `test/model-presentation.test.ts`；`topos-app/src/features/models/{ui/provider-pane.tsx,ui/model-library.tsx,model/model-library.ts}`                                                 |
| 3    | Red 三策略/dryRun/取消/幂等/崩溃；Green 组状态；Refactor 分离纯策略与决策；Wire 真实提交后开放选择            | `topos-host/src/+model-groups.ts`、`+model-group-store.ts`、`+model-group-decisions.ts`、`+model-group-rpc.ts` 与各自同名测试；`topos-app/src/features/models/ui/+ModelGroupsPage.tsx`、`+ModelGroupEditor.tsx`；共享提交接口待分配                               |
| 4    | Red 版本/限界/秘密过滤/事务/冲突；Green codec 和草稿；Refactor 复用档案校验；Wire 文件/链接/导出              | `topos-host/src/+model-exchange-codec.ts`、`+model-exchange-drafts.ts`、`+model-exchange-rpc.ts` 与同名测试；`model-doc.ts`、`model-rpc.ts`、`model-references.ts`；app models/ui 下新 `ModelImportDialog.tsx`、`ModelExportDialog.tsx`、`ProviderLinkDialog.tsx` |
| 5    | Red 白名单/协议不误判/文件变化/零 CLI 网络；Green 静态扫描；Refactor 各格式适配；Wire 138 复用确认事务        | `topos-host/src/+local-model-import.ts`、`+local-model-import-sources.ts` 及镜像测试；app models/ui 下新 `LocalProviderImportDialog.tsx`；不改 local-client 执行语义                                                                                              |
| 6    | Red 参数/删除影响/迟到结果；Green 复用 CRUD；Refactor 拆表单状态；Wire 16–20、103–104、119–120                | `topos-app/src/features/models/ui/{model-add-dialog,provider-editor,model-pick-step,model-detail-drawer,model-profile-form,model-profile-update}.tsx` 及局部 CSS；`topos-host/src/{model-rpc,model-references,model-catalog-rpc}.ts` 和相关测试                   |
| 7    | Red 辅助 owner/任务模型/命名竞争/取消；Green 宿主用途服务；Refactor 通用投影；Wire S2 标题、S9 记账、真实贡献 | `topos-host/src/+model-auxiliary.ts`、`+model-auxiliary-rpc.ts`、`+title-model-service.ts` 及镜像测试；app models/ui 下新 `AuxiliaryModelsPage.tsx`；`plugin-model-slots.ts` 仅通用投影如确需修改                                                                 |
| 8    | Red 未连接占位不可执行；Green C22 降级；Refactor 移除样本反馈；Wire S1b 挂页并验收                            | app models/ui 下新 `ManagedSourceUnavailable.tsx`，修改 `ModelCenter.tsx`、`model-center.module.css`；公共登记交 S1                                                                                                                                               |

每步核心逻辑定向变异并记录失败用例数、逐字节还原。未来只跑受影响包相关用例，例如 `pnpm --filter @topos/host exec vitest run test/model-groups.test.ts test/model-group-decisions.test.ts`（文件实施时新增），其余按实际新增/修改测试清单选择；受影响包分别运行 `pnpm --filter @topos/host typecheck` / `lint`、`pnpm --filter @topos/app typecheck` / `lint`、`pnpm --filter @topos/ui typecheck` / `lint`。恢复/装配跨层证据沿既有 BDD 框架补最少主流程与独立失败分支，由指挥选择受影响场景。本文不授权全仓测试，不声称任何计划命令已跑。

### 8.1 不碰文件与串行裁决点

- 本阶段只新增本文，不写 slices 回执；实际实施回执在后续阶段写，不能把场景规划记成实现完成。
- S1：`topos-app/src/shared/theme/**`、`topos-ui/src/shared/**`、app/shell、app/routing、`AppSettings.tsx`、settings-nav、WorkspaceRoutes、app-state、宿主 control/main、壳 lib.rs；只提供导出/清单交其注册。
- S2：features/conversation、onboarding、Conversation 组合文件、标题存储、任务导入/浮窗；S3 不改标题存储或重写用户事件。
- S7：preferences/security、desktop-config、主题媒体、转写插件；S5：capabilities、PluginModelSection；S9：用量/诊断。具体插件业务及 manifest 归原 owner。
- 需指挥分配后串行接线：`topos-host/src/{session-submit-rpc,input-idempotency,thinking-snapshot,types,run-driver}.ts` 及可能的 host.ts。组在宿主适配层展开具体模型；若扩公开事件/类型先裁决，不顺手重构 runtime。
- 不改 core 配置作用域/解析器、不占插件 extensions、不改 CLI、依赖、lockfile、边界守卫或全量测试配置；Q1–Q5 若要求这些变更，先另定范围和文件。

### 8.2 文档核对和后续真机验证

本阶段仅规则/源码/原型读取、图片目视对照、本文覆盖/路径/写入范围核对，无产品代码变更，无测试、lint、构建、供应商连通或项目门禁通过结论。Sumi 查询已恢复但共享状态回执未落，需指挥侧补记；未运行 boundary confirm/run check。

后续真机：macOS/Windows 浮层及背景材质、系统减少透明/动态、580 宽设置/长列表滚动、二级参数面焦点/Esc、文件对话框取消/同名、链接剪贴板、读取权限拒绝。实际目录、生成、取消分别取证，不能用健康/目录结果替代任务验收。新增错误/冲突界面需事前设计记录。

## 9. 待指挥裁决

1. **Q1 配置作用域。** 推荐保留现有本机共享渠道/凭据/默认/binding，新组及显示偏好按当前用户 DocStore；不标工作区专属。若要求目录也用户隔离，需独立迁移和 CLI 兼容规格，不能仅前端加 userId。
2. **Q2 组采用时机、每轮与快照接线。** 推荐每条新用户输入准入时解析并持久化，排队/重试不重选；组默认 session 固定，input 显式开启；不在工具循环换模型，不自动跨来源重发。需分配共享提交及完整快照/决策事实接线，接受与 Cindy 派发提交点的差异。若只批准配置/预览，则真实组选用须标未完成并禁用；跨文档恢复证据未闭环前不开放 input。
3. **Q3 本机导入格式和协议范围。** 推荐首期完成 OpenCode 静态 JSON 的可映射 API 路由；其他来源能读则如实预览协议不支持，不能解析的 TOML/JSONC 显示格式不支持，保留手动配置。当前未发现声明解析依赖。若需 Cindy 同等协议/格式，须允许解析器/适配包与跨片接口范围，不能用正则或协议改名绕开。
4. **Q4 交换兼容面和密钥。** 推荐仅 Topos v1 JSON/粘贴自包含链接，采用拟议 scheme/限界；不自动兼容 Cindy、不注册 OS deep-link、不抓外部 URL。导出/分享一律无密钥，文件输入显式凭据需单独确认。含密钥导出若确需增加须另定规格。
5. **Q5 标题、归纳和用量。** 推荐 S3 宿主生成首轮标题、S2 提供 revision 保护写端口，自动请求默认关闭且需用户启用；归纳仅真实贡献，不固定平台插件用途。S2/S5/S9 需确认触发、持久输入/结果、导航及 usage 契约；现有 string completion 不能伪造 token。接口未提供时保持未提供/未记录，不能宣称 C03 已完成。

## R10c（2026-11-27）

供应商左栏承担排序、添加和导入，右栏直接呈现模型开关与用途筛选；收藏和辅助模型为左栏次级项。模型组以模式概览和页内新建/编辑组织，不显示无来源的价格、配额和已连接状态。

设计依据与亮暗参照：[R10 设计记录](../../design.md#r10--r10c-自动化与模型供应商2026-11-27)。这是用户提供的既有设计参照复用，实际原生截图由指挥验收。
