# Q3 伙伴与群聊 · 实现 A 能力层回执

2026-11-27。依据 `design.md`「第二阶段 spec 待裁决的裁决」，本轮不新增产品界面，不继续使用已作废的独立 HTML 初稿；不提交、不推送、不改锁文件。**已交付 G14/G15 的本机能力基础及 G16 生命周期、G18 降级；G16 资源与 G17 导入尚未具备跨组接口，不能宣称 G14–G18 全部实现。**

## 已接到真实入口的能力

新增独立 `@topos/plugin-companions`，在 `distribution/topos-plugin-bundles.json` 的 desktop 档位登记。插件激活注册控制贡献、后台服务、固定正文召唤提供方、运行隔离守卫和会话呈现投影。命令行发行档位未追加入口；没有在平台加入插件识别分支。

- 伙伴与角色定义分离：定义 owner 经 peer 解析固定正文及引用；实例保存自己的快照、工作区、名称、模型引用、关注状态、稳定主会话及对话标识。修改或删除原角色不改变已存快照。
- 创建请求持久幂等：同请求改变内容拒收；并发准备复用一次宿主会话创建；准备失败保留 `needs-attention` 记录，同请求恢复原身份，不把半成品发布为正常实例。再次打开主线不重复创建宿主已打开的会话。
- 主线、2–6 位伙伴群聊、双伙伴私聊和独立话题分别持久化；私聊按无序身份对确保唯一；话题按根消息唯一。消息引用只允许同对话。跨用户/工作区读取不到记录。
- 消息事务分配单调序号、记录请求结果；输入与模型执行分开记账。群聊按成员/选定身份顺序执行，每位每轮一次、最多六位。结束后不自主续圈；下一次显式发送形成新一轮。没有按显示名猜测 @ 身份的后端路径，客户端必须传成员 id。
- 固定输入 id 贯穿实际 `PluginAgentAccess.submit` 与 `readInputOutcome`。提交 ACK 不明只对账，不盲重发。后台订阅宿主事件推进后续成员，并在启动时读取持久账本恢复。
- 停止先封口、取消排队者，再请求宿主取消当前执行；没有终态回执保持 `stopping`，停止失败可重试，不假装已取消。迟到结果不发成新回复，也不唤醒后续成员。
- 暂停/归档/删除先封口并处理本插件执行，未确认停止保持 `pausing`；删除留下 tombstone 与只读历史，同创建请求不会复活实例。没有物理删除用户文件、共享角色定义或其他插件数据。
- 关注优先的伙伴/群混合摘要；无消息不造时间；只统计真实来信未读。只有前台可见且读到末尾才推进读位。表情状态幂等，不触发模型。历史按100条分页返回并指明 `hasMore`。
- 模型纯附件输出保留公开 locator/mediaType/name/bytes 引用，不当成空产出。当前提交端口只支持文本，非空输入附件明确拒绝，不能静默丢弃。
- 运行固定只读沙箱，不授予后台工具写权限。现有宿主会话入口可处理原生审批；本轮没有新增授权策略、自动授权或主动伙伴间循环。

## 公共导入路径与 RPC

主入口：`@topos/plugin-companions`（源码 `packages/topos-plugin-companions/src/index.ts`）。公开：`createCompanionControl(adapters?: CompanionResourceAdapters): PluginControlContribution`、`companionStore(docs,userId,workspaceId,guard?): CompanionStore`、`COMPANION_CONTROL_METHODS`、数据类型与 `HandoffRequest/HandoffReceipt`。第三方客户端建议消费类型并走标准 `plugin.call`；不把本入口的 Node 实现打进 webview。

控制贡献使用 `dataScope:'user'`，数据命名空间仅 `companions`。用户与 epoch 来自宿主上下文；`workspaceId` 可显式指定，否则取当前工作区，始终先由公开 `workspace.contextOf` 校验。不接受前端指定数据所有者。写入使用作用域守卫并在异步工作结束后复验。

| RPC                                     | 输入 / 返回                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `companions.create`                     | `{requestId,name,definitionId,modelProfileId?,workspaceId?}` → `Companion`。定义先经必需 peer 解析；主线准备失败可用同请求恢复。                                                                             |
| `companions.list/get`                   | list返回非删除、非准备中实例；get `{id}` → 固定工作区内实例。                                                                                                                                                |
| `companions.update`                     | `{id,requestId,expectedRevision,name,modelProfileId?}` → 版本递增的实例，不更换主线。                                                                                                                        |
| `companions.ensure-main`                | `{id}` → `{sessionId,conversationId}`，已打开会话复用；恢复准备失败时沿用原标识。                                                                                                                            |
| `companions.roster/follow`              | roster返回伙伴/群混合投影（真实摘要、活动次序、未读、相位）；follow `{id,requestId,expectedRevision,followed}`。                                                                                             |
| `companions.set-status`                 | `{id,requestId,expectedRevision,status:'active'                                                                                                                                                              | 'paused'                                                                       | 'archived' | 'deleted'}`→ 当前实例；暂停未结算可能返回`pausing`，需读状态或同请求重试。 |
| `conversations.create`                  | `{requestId,kind:'group'                                                                                                                                                                                     | 'direct',participantIds,name?}`→`Conversation`；group须2–6位，direct恰好两位。 |
| `conversations.list/get`                | get `{id,before?}` → 会话、至多100条消息、`hasMore`、表情及最近轮次；传上一页首条 sequence 继续向前。                                                                                                        |
| `conversations.send`                    | `{requestId,conversationId,text,responders?:string[],quoteId?,confirmTransfer?}` → `{message,turn}`；`responders:[]`只保存用户消息。私聊推理需要 `confirmTransfer:true`。                                    |
| `conversations.ensure-thread`           | `{requestId,conversationId,rootMessageId}` → 唯一独立线程；禁止嵌套线程及跨会话根引用。                                                                                                                      |
| `conversations.read/react`              | read `{id,sequence,visible,atEnd}`；react `{id,messageId,reaction,active}`。读位不回退，反复同一表情不重复。                                                                                                 |
| `conversations.stop/recover`            | stop `{id}`；recover `{id?}`；执行与恢复均读取持久输入结果，不重新推理已提交请求。                                                                                                                           |
| `handoff.accept`（Q3 owner，Q4消费）    | `{requestId,companionId,conversationId,text,sourceRef?,attachmentRefs?,confirmTransfer?}` → `HandoffReceipt`，含稳定 `handoffId/receiptId/inputId` 与原 conversation。首期非空附件拒收；不复制对话外的历史。 |
| `handoff.status/cancel`                 | `{handoffId}` → 同一交接回执；cancel只停止对应轮次，不能用旧交接标识停止后来新轮次。                                                                                                                         |
| `companions.resources`                  | `{id}` → memory/automations/skills 的可用性；默认均为 `available:false, reason:'owner-contract-unavailable'`。                                                                                               |
| `companions.connection/transfer/import` | connection固定返回local-only、remote/sync false；transfer与未接适配器的import返回 `CAPABILITY_UNAVAILABLE`，无伪队列或远端状态。                                                                             |

定义 owner 新增公开 `team.definitions.snapshot`（实现 `topos-plugin-team/src/node/definition-snapshot-control.ts`，由其插件激活真实注册）。输入 `{definitionId,workspaceId?}`，返回 `{schemaVersion:1,definitionId,hash,persona:{name,description,body,tools,source}}`。仅支持内置运行方式；正文含已保存的固定引用，限制1MiB；不返回本机源路径。

## 跨组适配点与真实阻塞

`src/resources.ts` 导出 `CompanionResourceAdapter.read({companionId,workspaceId})`、`CompanionResourceAdapters`。这是消费端窄适配点，默认缺席；没有实现记忆 owner 的 namespace、调度 owner 的归属/投递或 Q6 的扫描/安装能力。

1. **记忆隔离阻塞**：现有记忆插件的 `attachMemoryContext` 会自动召回用户/工作区记忆。故资源页返回不可用还不足以隔离伙伴。执行前检查与 `companions.isolation` 运行守卫均拒绝共享记忆配置；默认发行中记忆启用时，伙伴推理会以 `RESOURCE_ISOLATION_UNAVAILABLE` 失败。暂时停用记忆能力可运行无记忆的本机伙伴；本轮未替用户修改配置。记忆 owner须提供实例隔离的仓储/授权或安全的单会话禁用契约后再接入。不能宣称伙伴记忆已完成。
2. **调度/技能接口未就绪**：未创建调度、未生成下次执行时间、未复制技能/记忆事实；因此无后台资源需要本轮跨 owner 删除。后续须提供 ownerRef过滤、暂停在途回执、结果投递去重与授权撤销接口。当前 G16 只完成本插件生命周期，不是完整例行任务/授权产品能力。
3. **Q6导入未接入**：没有实现第三方格式扫描、包安装或角色副本创建；`companions.import`保持不可用。待Q6冻结标准预览/摘要/事务回执，再完成G17实例化。当前“从已有角色创建”通过 `companions.create`成立，不能等同于G17包导入。
4. **输入附件及执行授权**：`PluginAgentAccess.submit`当前没有输入附件字段；本轮只接文本并保留输出附件引用。伙伴主动互发工具、专属项目创建、实例资源授权/CAS、头像上传、群成员编辑/归档管理不在已完成项中；尚需公开能力与后续能力任务，不用空接口冒充完成。
5. **Q5生命周期**：插件后台close会取消自己在途输入并持久保留未结算状态；没有调用宿主退出、没有绕过Q5阻止退出策略。退出后未确认输入在下次恢复时只对账。
6. **Q1/壳与界面阶段**：仅贡献通用会话呈现字段，不新增侧栏集合slot、受管理会话隐藏或品牌/伙伴导航；这些由壳与Q1 owner接入。当前可由RPC验证，不声称侧栏“伙伴”已实现。

## 依赖与发行

新增包只有现有 workspace 依赖：core/node-api；按公开读取器动态消费 memory，登记为 optionalDependencies；测试映射另声明已有 work/contract 为开发依赖。manifest中定义owner必需、记忆/自动化/技能可选。没有新增外部库、没有更改 `pnpm-lock.yaml`。指挥需统一安装/更新锁文件，并构建后生成desktop插件目录。本机验证使用忽略目录中的临时node_modules软链复用已安装工具，没有执行安装。

测试配置以本包tsconfig中的公开入口映射为单一来源；映射仍经过插件边界检查，不改守卫登记表。没有静态依赖宿主包、深读平台私有路径或拼平台存储布局。

本轮新插件词表触发既有平台品牌文档中的“工作伙伴”。已将原文逐字节迁至 `distribution/brand/meyli/source-docs/brand-guidelines.md`，更新原 `design-system.md` 链接；SHA-256仍为 `01d21712939e95c058078c2a9d71b59b64668c545ebc63796bb51e876552b3da`。无运行时import、无界面变化；没有修改守卫或增加豁免。该文档路径移动不是新界面，也未借此宣称真机验收。

## 测试与变异证据

TDD：初始控制面6条核心用例在实现前全部因“能力尚未实现”失败；完成后接真实公开贡献入口。后续补充并发、真实DocStore、后台事件、守卫与附件行为。

- `pnpm --filter @topos/plugin-companions exec vitest run`：5文件、26条通过（control 11、executor 8、plugin 5、store 1、background 1）。覆盖独立身份/主线、幂等冲突、作用域、群/私聊/线程隔离、唯一话题、读位/表情、轮次预算、ACK丢失、停止/迟到/失败、准备恢复、并发创建、共享记忆拒收、输出附件及后台恢复。
- `pnpm --filter @topos/plugin-companions typecheck`、`lint`：通过。
- `pnpm --filter @topos/plugin-team exec vitest run test/node/definition-snapshot-control.test.ts test/node/definition-reference-control.test.ts test/node/summon-catalog.test.ts`：3文件、19条通过。该包lint通过。
- `pnpm --filter @topos/plugin-team typecheck`：未通过本机既有源码别名/缺dist基线，报contract、work/wire、core/thinking等公开入口无法解析，以及既有测试类型错误。本轮新测试自身context断言错误已修。额外用临时配置保留该包严格选项、为缺失公开入口补源码别名，仅包含本轮源文件及其依赖/新测试，`pnpm --filter @topos/plugin-team exec tsc -p /tmp/topos-q3-typecheck.json --noEmit`通过。未修改该包tsconfig掩盖基线问题；指挥安装/构建后须复验完整包typecheck。
- `pnpm --filter @topos/plugin-acceptance exec vitest run test/package/bundled-manifest-contract.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-cross-package-boundary.test.ts test/package/plugin-no-platform-layout.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts`：6文件、65条通过。初次拦截促成声明开发依赖、去除重复测试别名与品牌文档归属修复，未改守卫。
- 变异：仅移除 `executor.ts` 对 `stopping` 的终态隔离分支，执行 `pnpm --filter @topos/plugin-companions exec vitest run test/executor.test.ts`：8条中1条失败（停止后迟到结果不应发布），7条通过；逐字节还原后8条通过。还原前后SHA-256同为 `2dd3f381db018cfdd0bdf3333c4df0dd9e052bc8948c5740a48716ee5d30847d`。
- Sumi delta首次PASS：`r20261127040035107-92c8b3`；收口回执在文末补记。不运行全仓测试。

## 指挥复验与界面后续

无Rust文件、无新增监听端口用例，不需cargo代编译。没有真实模型供应商调用/完整桌面宿主RPC验收；所列行为测试通过公开插件入口与真实文档存储、可控会话端口完成，不能等同于供应商出片或真机验收。

指挥需：统一安装与锁文件后构建新包和定义owner、生成desktop catalog；确认新插件可由真实 `plugin.call`调用；在记忆停用或隔离接口接入后跑一轮真实双伙伴群聊与单次私聊交接，确认结果/审批/停止/重启后的对账；复验完整定义包typecheck。Q6/记忆/调度/技能owner接口接入前，上述资源与导入维持不可用。

界面阶段再做：R1壳内gallery真实组件初稿、伙伴混合集合/详情/群聊/私聊/线程、模型与资源配置、错误恢复/键盘路径、亮暗/窄窗及原生截图。独立HTML初稿已作废，本轮没有重新产出。

收口：Sumi `run check` delta **PASS**，`r20261127040644565-3d2589`；`git diff --check`通过，锁文件无改动。最后一次代码变化为容量错误反馈措辞，随后新包lint和Sumi复验通过；`sourceRef`持久接线的5条插件用例、类型检查与lint亦已复验通过。执行器最终SHA-256与变异前一致。Sumi列出的5条protected-path info为基线提示，本片实际改动范围以git状态及本回执为准，未修改其中的宿主或其他插件配置。

临时严格类型检查配置可重建：extends定义包现有tsconfig，baseUrl取定义包根，typeRoots取该包`node_modules/@types`；补contract根、work/wire、core/thinking三个公开入口的源码别名；include本轮快照控制源文件、插件激活源文件与新增快照测试。它用于区分本轮类型正确性与完整包的既有构建/别名基线，不能取代后者。

## 第二阶段：真实组件 gallery 初稿

本节为能力层合入后的独立设计交付。覆盖 G14–G18 / Q3-01 至 Q3-09，九个入口完整列于 [UX 索引](../specs/q3-companions/ux/index.md)。旧九张独立 HTML 已删除。仅 gallery 与开发期类型/依赖声明有变化，未改产品页面、能力实现、RPC、manifest surface 或真实存储行为。

### 交付与接口

- 插件自身 `packages/topos-plugin-companions/gallery/preview.tsx` 拥有伙伴段、九个场景、确定样例与内存交互；使用 antd、公共 `SettingsGroup` / `SettingsRow` / `EditorDialog` / `DangerConfirmation`。
- 平台 `packages/topos-app/gallery/surface-preview.tsx` 仅提供领域无关的 gallery 挂载。查询参数 `owner` 定位所有者的 `gallery/preview.tsx`，后者导出 `Preview({ query: URLSearchParams, render(slots): ReactNode })`；槽形状为 `{ sidebar: ReactNode; content: ReactNode; tools?: ReactNode }`。挂到真实 `AppShell`、`AppSidebar` 的现有 `beforeTasks` / `titlebar` 插槽，不新增生产公共接口。
- 主态默认有数据；`screen=roster|profile|main|group|direct|memory|routines|import|connection`，`state=ready|empty|loading|failed|disconnected`；`scheme=light|dark`。连接页保持本机和未连接，无云在线样例。
- 样例集中于插件 gallery；无网络、文件读取、真实模型回复或持久化。创建弹层用于表单审阅和主态导航；不承诺创建后端身份。记忆编辑、开关、引用、回应、输入消息仅作用于当前预览。
- 仅复用现有版本，插件新增开发依赖声明 `@topos/ui`、React、antd、图标及 React 类型，并将 gallery 纳入自身 typecheck/lint。未安装外部新依赖、未修改锁文件；指挥统一整理锁文件时需纳入这些开发依赖声明。生产依赖与运行时装配未改变。

### 验证记录

- 已按用户要求首先登记 `boundary confirm`，随后查询 Sumi task / context。
- `pnpm --filter '@topos/app^...' build`：6 个既有依赖包构建退出 0，仅补齐本地缺失的忽略产物，未运行全仓测试。
- `pnpm --filter @topos/app typecheck`、`pnpm --filter @topos/app lint`：最终退出 0。
- `pnpm --filter @topos/plugin-companions typecheck`、`pnpm --filter @topos/plugin-companions lint`：最终退出 0。
- 专项调用 Vite `build`，入口为 `packages/topos-app/gallery/surface-preview.html`，输出 `/private/tmp/topos-q3-gallery-build`：退出 0，真实壳及插件动态入口可被打包。保留既有依赖的 eval 与大块体积警告，未为 gallery 夹带打包重构。此结果不等同于浏览器视觉验收。
- `impeccable detect --json` 检查插件 gallery 与平台挂载器：`[]`；`git diff --check` 退出 0。
- 本轮纯设计预览，未变更核心能力逻辑，不新增表现层断言、不重跑能力层测试或变异检验。能力层已有测试与变异记录仍见本回执前文。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：`PASS check#r20261127062318195-d52632`，`tier=delta`、边界已确认。5 条 info 为工具报告的既有保护路径提示；当前 `git status` 未修改这些 control 或其他插件清单。

### 待审阅与下一阶段

- 指挥按索引逐张截亮暗图；核对 260px 侧栏、伙伴摘要密度、914px 对话轨道、920px 设置区、340px 话题，以及窄窗列表重排和侧栏抽屉。本轮未获取新的浏览器渲染截图，不声称像素或焦点验收通过。
- 需浏览器/真机确认 antd 弹层的 Tab / Esc / 焦点归还、触屏消息操作、减少动态效果/透明、原生材质。浏览器不能替代原生验收。
- 实际身份创建与成员校验、模型执行/取消/恢复、记忆冲突、例行任务解析、导入安全和可选能力降级等，留给界面阶段通过公开契约接线。预览不是功能完成回执。

## Gallery 第一轮审阅返工

- 当前 HEAD 与集成分支均为 `866fbbeac`，未尝试写 git 元数据或提交。
- 已逐张读完 `device/gal/q3-27-{light,dark}.png` 至 `q3-35-{light,dark}.png` 共 18 张，核对报告 18 个 URL 的错误列为空，并重新查看 Cindy 首页截图。原始九入口和对应功能保留，索引已更新为相对 `/gallery/` 地址。
- 修复：右下角单行浮动审阅面板；初始化真实标题栏尺寸，解决左上角图标与新建重叠；三类列表选中态改为中性 token；名称头像与群成员头像堆叠；用户消息靠右、伙伴靠左、消息间距 24px、悬浮菜单退出文档流；完善任务 `preview` 和中文工作区、用户样例；话题初始焦点和关闭后的归还。
- 共用组件修改：`packages/topos-ui/src/shared/ui/TaskDialogs.tsx`，`EditorDialog` 的入场回调选择有效输入或主操作聚焦，公开签名不变；`DangerConfirmation` 复用此行为。未调整焦点样式，不影响提交、取消、Esc 或存储。此处为本轮指挥明确要求的共享弹层修复，不扩展能力层。
- 行为验证：现有 `packages/topos-app/test/app/composition/v6-dialog-behavior.test.tsx` 增加初始输入获得焦点的断言；修复前 1 失败 / 1 通过，实际焦点是关闭按钮；修复后同一文件 2 条通过。命令：`pnpm --filter @topos/app exec vitest run test/app/composition/v6-dialog-behavior.test.tsx`。本轮非核心能力逻辑改动，不新增变异检验。
- 一次测试命令误用 `test -- <路径>`，参数未限制用例范围，触发包内其他用例后已中止（130）；该次不作为任何验证通过依据。随后只使用上面的单文件命令，未运行全仓测试。
- `@topos/app`、`@topos/plugin-companions`、`@topos/ui` 的包级 typecheck/lint 均退出 0；`pnpm --filter @topos/ui build` 退出 0，使预览消费到更新后的公共组件。
- `impeccable detect --json` 对本轮 gallery 与共用弹层检查返回 `[]`；`git diff --check` 退出 0。`packages/topos-app/gallery/surface-preview.html` 使用常规 Vite 配置专项构建退出 0，产物 `/private/tmp/topos-q3-review-build`；静态核对 HTML 引用的本地资源存在，插件入口导出 `Preview`，保留既有依赖的 eval 和大块体积警告。最终 `sumi run check`：`PASS check#r20261127065520926-a32587`，`tier=delta`；5 条 info 均为既有保护路径提示，本轮未修改这些路径。
- 无依赖或锁文件新增改动；此前 gallery 所需开发依赖声明仍保留待指挥统一整理锁文件。未接真实 RPC、网络或持久化。
- 待指挥复审：新版九入口亮暗 1280×800 截图、右下角面板与输入器/长表单的边界、窄窗、鼠标与键盘打开弹层、话题关闭后的焦点归还。本轮尚无新版渲染截图，不声称视觉验收通过。
