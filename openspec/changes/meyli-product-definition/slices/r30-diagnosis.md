# R30a 六项诊断

日期：2026-11-30。源码基线：`d7d0fef4b`。方法：只读源码、清单、调用者与 Git 跟踪文本扫描；未运行产品、真实 CLI 或主模型，未接触用户真实存储。现状与方案分别列明。定义与裁决见 [design](../design.md)，边界已确认。

## 1. 产品定义 change

**现状**：`packages/topos-app/PRODUCT.md` 使用企业个人研发画像与陪伴标语；v6 的 `design.md` 同时保存了竞品对照、补齐功能及多次覆盖记录。不存在本次产品定义 change。`control/rules/governance-debt.md` 要求设计决策保存在 OpenSpec change，而非另起平行规划树。

**方案**：本 change 承载新裁决、叙事、十二个月三阶段、转向、M0–M6、功能地图、反模式与风险。用户明确建议的 `meyli-product-definition` 名称优先于常设 `topos-*` 命名。根 `specs/r30/boundary.md` 只按用户要求保存边界，产品设计仍在本 change。

**涉及文件**：`proposal.md`、`design.md`、`tasks.md`、`specs/product-direction/spec.md`、本诊断与 `assets/`。只读输入为用户指定三份调研，已完整阅读；不复制其本机绝对路径。

**风险**：调研混有尚未确认建议和未经实测的能力表，尤其「汇报不需要主模型」、可选匿名上报、闭源发行版与零配置啊哈。全部被最终裁决覆盖。月度目标只是排期假设。不能将 R30a 与 M0/合并完成混淆。

**验收**：定义、目标画像、唯一负责人、主模型依赖、全部开源与不加匿名上报逐项可查；所有执行引擎能力标后续，不宣称已实现。M0 必须等待六项产品交付与 PR #448 合并。

## 2. 冲突文档与界面标语

**现状与调用者**：

| 位置                                                                                                | 冲突与实际消费                                                                              |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `packages/topos-app/PRODUCT.md` Users / Positioning / Capabilities / Brand Commitments / Principles | 企业画像、企业级承诺、原标语、首屏表达优先；被 impeccable context 读取，直接影响后续设计    |
| `openspec/changes/topos-desktop-ux-v6/design.md`                                                    | 对照验收、补齐功能与历史条款分散在多节；不是改一个标题就结束                                |
| `distribution/brand/meyli/source-docs/brand-guidelines.md:9`                                        | 支持范围仍写参考 Cindy；须标历史约定已被新产品裁决替代                                      |
| `packages/topos-app/src/assets/meyli/source-docs/`                                                  | 品牌运行资产旁有同源说明与 reference-study；须核对冲突文本和来源同步，历史出处不伪造        |
| `packages/topos-plugin-external-agent/README.md`                                                    | @ 派发、每任务工作树、完全放行是当前路径，应标将被引擎 P1–P3 取代，不能写成当前已支持新权限 |
| `control/rules/user-facing-copy.md`                                                                 | 开头、判据及「您」的理由使用企业画像；术语表「专家→Agent」也与用户裁决冲突                  |
| `packages/topos-app/src/shared/lib/brand.ts:39` → `features/diagnostics/ui/AboutCenter.tsx:63`      | BRAND_TAGLINE 的唯一运行时引用在关于页；常量修改会改变用户可见文案，需要按事前设计流程      |

**方案**：后续实施修改上述冲突，v6 逐处标「已废止，见本 change」，保留原记录和来源。外部执行 README 明确区分今日行为与未来替代。保留平静准确、内部标识禁令、错误下一步等措辞要求；本轮不扩成全产品第二人称改写或全局专家改名工程。

**风险**：受保护 control 路径若被 hook 拒绝，不修改守卫，记录具体拒绝原因交指挥。规则提到的 `app/ui test/package/user-facing-agent-copy.test.ts` 与 `team test/surface/user-facing-agent-copy.test.ts` 在本基线对应路径不存在，不能引用为已通过的门禁。品牌文件可能有派生副本，须比对来源与哈希职责，不擅自重生图标。

**验收**：旧方向不再作为有效设计依据；历史可追溯；关于页使用新标语；README 没有把未来路线当现有行为；受保护路径结果如实记录。本轮仅定位，不做替换。

## 3. 单一梅莉与专家兼容

### 现状：真实链路

- `packages/topos-plugin-companions/package.json` 声明 surface `companions-home`、sidebar、controls、summon provider、background service、session projection；必需依赖 team，可选 memory/automation/skill。`src/plugin.ts` 注册同一条链。平台 `AppSidebar` 只渲染贡献，不应加入伙伴特判。
- `src/surface/CompanionApp.tsx` 读 `port.companions()`，呈现多伙伴列表、搜索、新建、设置抽屉；`CreateDialog.tsx` → `surface/port.ts` → `companions.create` → `control.ts` → `instances.ts:createCompanion`。侧栏 `ui-projection.ts:sidebar` 另有 create/manage 动作和逐角色项，两个入口都要收敛。
- `default-companion.ts:ensureDefaultCompanion` 仅在完全无伙伴历史且无默认请求时创建。故「只有旧自建角色」的工作区今天不会自动得到梅莉。默认身份以 `requestId=default-companion-v1` 产生 `builtin=true`；不是名称唯一约束。
- 创建经声明 peers 调 `team.definitions.snapshot`；`team/src/node/definition-snapshot-control.ts` 封存定义。`default-companion.ts` 另经 `team.agents.list/save` 建默认定义。定义表不是伙伴实例表。

### 数据形态

`src/types.ts` 的 State v1 是一份整体文档：companions、conversations、messages、links、turns、reactions、requests 与 activitySequence。`store.ts` 用 `userDataDocKey(userId, 'companions', encodeURIComponent(workspaceId)+'.json')` 分区，只读写本插件键空间，有串行更新、状态验证与 16 MiB 上限。

每个实例包括 uuid、revision、workspaceId、builtin、definition 固定快照（含正文/hash）、name/avatar/greeting、canonicalSessionId、conversationId、status、modelProfileId、toolNames。tools 缺省是跟随全局，空数组是关闭全部，二者不得合并。状态含 provisioning/needs-attention/active/pausing/paused/archived/deleted。

`instances.ts:ensureMain` 恢复原会话、绑定记忆、selectSummon、initializeSession；恢复不到时会更换 canonicalSessionId 和 link。`session-identity.ts` 含头像、评论操作和设置入口；`plugin.ts` 会话投影 hidden=true/reusable=false。`background.ts` 启动时为未删除实例 ensure-main 并 recover，关闭会 stop 对话。

`instance-memory.ts` 经 peers 使用 `memory.instances.*`，scope 固定 `{kind:'instance',owner:<原所有者>,instanceId:<原实例id>}`；`execution-access.ts` 执行前绑定并核对范围；`run-guard.ts` 校验运行的相同范围。不能只换 owner/id 就认为记忆完成迁移。

专家的现有承载有两类：team 的 AgentProfile（`agent-profile.ts`、`node/agent-control.ts`、`node/summon-catalog.ts`）和伙伴中的固定快照。AgentProfile 保存会写自己的档案与专家配置卡；tools/writable 等语义不同，不能直接结构转换后删除源文件。伙伴 `summon-provider.ts` 目前 list 返回空，只按旧 id resolve 固定正文与工具子集；直接让它开始列全部专家，不会自动完成新会话记忆绑定。

### 方案

选择所有者兼容读取：不跨插件搬数据，不生成第二份可变角色正文。保留整个 State v1；产品身份固定为一个梅莉，工作区上下文独立。插件单一入口替代多伙伴区，旧非产品角色进入所有者的「专家」兼容面，可查资料/原会话/记忆/能力，使用动作仍经 `ensure-main` 打开原会话，用户发送才执行。现有 team 定义目录继续按其契约存在，不按名字与实例合并。

身份识别用 builtin/默认请求/定义关系，不能用名称或数组第一项。缺默认时幂等补建；多默认/修改过默认资料要保留来源和原始资料副本，再建立明确唯一身份索引。副本是恢复依据，不是另一份活跃配置来源。归档/删除不复活；原群组、线程、消息引用可从历史查看，不新增群聊流程。在途轮次按原 id 恢复/结算，不重发。

**涉及文件**：本节所列 companions 源码、`roster.ts`、`lifecycle.ts`、`state-validation.ts`、`surface/ProfileView.tsx`、`MemoryView.tsx`、`CompanionAction.tsx`、清单与 gallery。重点现有用例：`default-companion`、`store`、`sidebar`、`control`、`instance-runtime`、`session-identity`、`call-context`、`surface/port`、`surface/conversation`。team 与平台路径本轮只作证据，不默认扩大修改范围。

**风险**：坏档不能按空数据重新初始化；重名、多个实例同一定义、默认记录被删、跨工作区、工具 null/[]、实例模型失效、附件 sourceRef、请求幂等键、旧未完成轮次、隐藏会话与重启恢复均可能丢失或串写。记忆不可用时明确降级，不声称没有记忆。固定唯一梅莉身份不能抹掉用户改过的默认资料。

**验收**：准备全新、仅旧角色、重名、修改默认、多工作区、归档/删除、在途轮次、损坏存储夹具；升级前后对正文/hash、id、消息/附件、会话链接、scope、工具集合逐项核对。打开专家能沿真实主模型执行，读到自己的记忆且读不到别人的；重启不重复创建、不重发执行。mutation 至少破坏默认身份判断、记忆 owner/id 或工具空集合之一，相关行为用例必须失败。R30a 未执行这些迁移测试。

## 4. 主模型交班简报

### 现状与来源

- `app/composition/ConversationWorkspace.tsx:445–448` 的真实首屏顺序为 Launchpad → error → composer → LaunchpadSuggestions。`Launchpad.tsx` 可显示称呼问句；`HomeSuggestions.tsx` 使用 `home-prompt-templates.ts`、shuffle 与隐藏偏好。仅替换 Launchpad 不会删除模板接线。
- 宿主 `task-rpc.ts` 注册 `task-status.snapshot`，`task-status.ts` 列全部工作区（includeHidden=true），读持久 `run.settled` 推导 completed/failed/stopped，输出 epoch/revision、状态与 incompleteWorkspaceIds。它没有完整交班时间窗、交付产物与生成文本。
- `q1-task-rpc.ts` → `task-attention.ts` 由 historyRecords、host.requests、live phase、task organization 派生 needsResponse/error/running/unread；snapshot 过滤 hidden session，最多每工作区 1000 条并标不完整。因此直接采用此快照会漏掉伙伴隐藏会话。
- `task-evidence.ts` / `history/history-read.ts` 可追溯会话依据；会话 phase=idle 不等于交付。普通成功结束也不等于用户已经验收。

### 主模型通道

`host.ts:requireModel` → `model-selection.ts:selectedTransportParts` → `model-doc.ts:transportPartsFor/currentTransportParts` 在未传 id 时解析当前默认对话模型；未配时有明确错误。传输由宿主组合根具体化，渲染层不得取密钥。

已有 `auxiliary/calls.ts` 记录辅助调用，先 append user.message，再 createModelRequestAssembler、complete、append assistant.message，保存 usage/revision 并处理取消；但它的用途与 routes 只有标题和提问建议，不能把它冒称已存在的简报 API。`plugin-control-completion.ts` 则要求模型槽归当前插件且已绑定，伙伴清单 `modelSlots=[]`，也不是主模型入口。

### 方案

新增宿主中性简报事实/生成控制面，前端通过 bridge 读取；不从 UI 导入宿主内部、不点名插件、不抓取私有目录。四类事实在宿主统一处理引用、用户/工作区范围、终态、请求与去重。隐藏长期会话需通过现有公开会话投影或所有者贡献可见事实，不私自放开所有内部会话。M4 才补全通道/自动化来源。

生成采用当前主模型，复用调用记账机制，事件摘要先记录再送模型，无工具执行权；输出只引用本次来源，失效/越界引用视为失败。原始事实不受模型结果覆盖。用户可知所选模型会收到事件摘要。来源变动、主模型变化、切工作区时取消或判过期；日志不进入自身下一次摘要。

首屏始终保留 composer。无模型先给「设置 → 模型」；无历史给选择工作区、配置模型、描述任务；存在真实已连接能力才显示，不在 R30 加引擎探测。加载、网络/凭据失败、部分工作区读取失败、空模型输出都如实反馈。旧简报带时间与范围，刷新不丢草稿。无主模型不是一句虚构的梅莉自述。

**涉及文件**：app 组合层 `Launchpad.tsx`、`ConversationWorkspace.tsx`、`HomeSuggestions.tsx`、`home-prompt-templates.ts`、`launchpad-v6.module.css`，新中性 features 数据/应用层；host `task-status.ts`、`task-attention.ts`、`task-evidence.ts`、`model-doc.ts`、新服务及 RPC 注册。`features/preferences/ui/GeneralCenter.tsx` 仍提供「首页建议」开关，也须随模板退役；偏好 `home-suggestions` 仅在无其他调用者时去除 UI 功能，保留用户存储无害键，不做无关偏好重构。

**风险**：隐藏会话漏计、系统生成日志自循环、未完成当完成、跨工作区泄漏、模型幻觉、过时结果覆盖、逐会话扫全日志成本、来源部分失败误报为空、实际远端调用隐含成本。采用有界事实、引用校验、范围修订和取消，不构建另一套任务状态账本。

**验收**：状态映射涵盖 running/needs-input/ok/error/interrupted/未知，引用可打开原会话；多个来源同一运行不重复。无模型零调用、失败仍可输入、切换工作区迟到结果被丢弃、刷新保留草稿、部分失败显式、模型输入有日志与用量、无自身循环；伪造引用无法成为有效简报。核心行为做区分性测试与变异，UI 文案/颜色不写死断言。R30a 未做运行验证。

## 5. 删除远程连接 / 共享任务空壳

**现状**：`system-settings-pages.ts` 的 remote/shared 两项都引用 `ExternalConnectionsCenter`。组件并非只有一行占位：主区显示未连接与不可执行的启用说明，下方 `LocalConnectionOptions` 提供本机模型范围、可信设备空态、待发布任务范围。

调用闭包：`ExternalConnectionsCenter.tsx` → `ExternalDraftDialogs.tsx` 的 RemoteScopeDraftDialog/TaskShareDraftDialog → 通用 SystemPort → `system-services-rpc.ts` 的 `external.drafts.read/remote.save/task.save/task.remove` → `external-drafts.ts`。前端类型在 `features/diagnostics/model/system-types.ts` 的 ShareDraft/ExternalDrafts；索引导出在 `features/diagnostics/index.ts`。专用 CSS 位于 `ui/system-settings.module.css` 的 `.external` 和 data-connection-page 分支。

全包检索未发现其他生产调用者；相关用例为 app `test/features/diagnostics/ui/remote-draft.test.tsx` 与 host `test/external-drafts.test.ts`。`settings-nav-icon.tsx` 有 remote/shared 图标映射；`settings-nav.ts` 保留 connections 空分组，注册项撤销后自然隐藏。`use-settings-pane.ts` / `settledSettingsPane` 已有无效入口回退，需实际验证旧深链。

**方案**：删除注册、导出、专用组件、类型/样式片段、仅供空壳的四条 RPC、实现和配套占位用例。保留通用 SystemPort、其他 diagnostics 功能与公开分组契约。旧 `desktop-remote-draft.json` 与 `desktop-share-drafts.json`不删除、不读写、不补迁移服务。

**涉及文件**：上面闭包，以及 `test/app/composition/settings-registration.test.tsx`、设置导航集成和搜索/深链验收。`packages/topos-plugin-ssh` 的真实远程操作、`topos-plugin-assistant-channels` 中“共享任务会话”的来源语义不属于空壳，不能关键词删掉。companions/gallery/Profile.tsx 仍有远程连接示意块，需查是否只是画廊旧样本并清理误导，不删其真实资源隔离能力。

**风险**：删导航但表单仍可达、RPC 残留、误删共享基础组件、旧入口白屏、静默丢草稿。组名和契约不是空壳组件，不做整仓关键词删除。

**验收**：生产引用闭包为零；导航/搜索不再列两项；旧 deep link 落到可用设置页；关闭设置返回原输入；旧草稿字节不变；模型、诊断、消息通道与 SSH 入口不受影响。用例守注册与可导航行为，不守具体文案。

## 6. 个人路径与日志清理

**现状**：仅 Git 跟踪文本做基线扫描，模式覆盖 macOS/Linux 主目录、Windows Users、临时 Claude 路径。共 94 个候选文件：openspec 91 个、tools 3 个；对应匹配行 586 / 8，其中 v6 43 个文件。计数是候选路径，含通用示例和动态表达式，不等同于 594 条个人信息泄漏。详见 [候选清单](r30-path-inventory.md)，只列相对文件与行号，不复制敏感正文。

重点日志：`topos-desktop-ux-v6/assets/r25d/validation.txt`、`assets/r27d/evidence/app-tests.log`；v6 的 feature-gap、slices、旧图稿源亦有候选。tools 候选为 `affected-tests-receipt.test.ts`、`lint-scope.test.ts`、`guard-git-branch.mjs`，前两者为路径夹具，后一处包含运行时识别逻辑，不能机械替换正则或变量。

**方案**：后续按候选分类：仓内路径换相对路径；外部输入换 `<reference-root>`；用户主目录换 `<home>`；可执行测试用临时目录或 `os.homedir()` 派生。日志保留错误、命令、退出码和相对栈位置，注明脱敏，不能把旧运行日志改造成新验证。若替换影响文件哈希、清单引用，要同步明确其为脱敏后哈希，保留原验证结论范围。

**涉及文件**：清单逐项核对 openspec/ 与 tools/；排除依赖与未跟踪本机文件。PNG/录屏可能含像素内路径，文本扫描不能证明图片脱敏，需后续逐张查看相关截图。本轮新图使用示例任务，不出现用户名、主目录和凭据。

**风险**：占位字符串破坏运行命令、篡改历史结论、漏掉 Windows 或图像内信息、全仓扩删无关示例。优先清理 v6 真信息，其余候选只做有事实依据的同类处理。

**验收**：复扫跟踪文件，逐条归类剩余命中；新文档和图源无真实用户名/主目录；相对链接可解析；tools 测试按影响范围验证。不能用候选数归零替代脚本语义核对。本轮仅调查与清单，未执行存量清理。

## 证据范围

本报告的“未发现其他调用者”指当前 Git 工作树下源码搜索结果，不保证外部分发客户端没有使用旧 RPC。后续删除前应再检索最终 diff 与已发布契约。本轮未改任何 packages/、control/、distribution/ 或 tools/ 文件，没有产品行为变化，不运行全量产品测试或冒称真机验收。

## R33 追加更正（2026-11-30）

本文保留历史。定义句、品类、对外第一句为「草案，用户未批准（2026-11-30 否定）」，不得作为裁决；交班简报首屏「用户已撤销（2026-11-30）」，旧实现与验证不表示继续授权。撤销清单与本轮证据见 [r33.md](r33.md)。
