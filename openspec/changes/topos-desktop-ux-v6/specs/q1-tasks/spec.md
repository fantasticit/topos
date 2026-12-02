# Q1 任务组织与会话控制功能规格

版本：初稿 v1，2026-11-26（工作区日期）。状态：待指挥审阅，未进入产品实现。范围为 G01–G07、G27、G33，共九个差距单元；G01 分三份子规格，G03/G04/G07/G27 按各自行为独立验收。用户要求的本机闭环覆盖此前禁止外部依赖功能中的本机部分；云同步、远程执行、在线分享保持未连接，不创建虚构服务结果。

## 0. 设计依据与现状

- 权威边界：`../../design.md` 末尾第二阶段用户裁决；差距：`../../cindy-feature-gap.md` §2–4；机制摘要：`../../cindy-capability-research.md`。本稿是新增功能设计，不宣称 Cindy 安装版已开放源码中的全部能力。
- Cindy 源码基准 `d0d6a9d3a31ffb16d6cf2b79c448a93a841de1fc`。下文 C = `/tmp/topos-cindy-ux-reference/apps/desktop/src/`；R = C 的 `renderer/`；M = C 的 `main/`；D = 参考仓 `docs/product-rules/`。路径是只读证据，不是 Topos 依赖。
- 视觉基准：已看 Cindy `home-dark.png`、`settings-general-dark.png`；它们只有任务壳和设置布局证据，**没有**消息菜单、回退、目标、标签、搜索等实机截图。后者按源码画，不伪称逐页实机对等。完整截图路径在 `ux/index.md`。
- 已对照设计包 `assets/v6/frames/{light,dark}-{002,011,023}.png` 六张图及 `settings.js`、`settings-dialogs.js`，字段取其结构，R0 中性基线覆盖旧绿色；不复制金额、设备、版本、模型和统计样本。新场景不占用旧 routes.csv 编号。
- Topos 可复用证据：`packages/topos-core/src/session/fork-rebase.ts` 已校验展示批次完整性并重绑序号；`packages/topos-host/src/task-{rpc,metadata,title,import,seed}.ts` 已有标题 revision、导入种子和手动标题优先；`input-idempotency.ts` 是同进程合并加开始运行后的日志去重，**不是**所有队列状态的持久恰好一次保证；`model-auxiliary.ts` 中标题用途目前 unprovided。必须补真实 owner 与调用者，不能仅解开禁用按钮。

## 1. 共用契约与不变量（全部为拟新增，除明确标注的现有接口）

### 身份、存储和权限

`TaskRef = {workspaceId, sessionId}` 沿用宿主现有形状；当前用户来自连接上下文，不接受请求自报 userId。`MessageAnchor = {messageId, inputId?, seq, historyRevision}` 是宿主对真实记录的稳定投影，不用数组下标。每个写请求带 `requestId`、`expectedRevision`，作用域先核验再取数；响应和事件带 `ownerEpoch`，切用户、工作区或窗口关闭后丢弃旧响应。

事实事件追加到会话日志，不能重写、截断既有 JSONL。历史操作通过通用修订/投影使旧记录退出后续模型上下文，原记录仍可审计；实现前必须验证模型投影与展示投影同时生效。宿主元数据使用现有作用域布局和原子文档端口，插件只使用公开 `dataDir`/`userDataDocKey`，不得自拼用户目录。多文档关联用持久事务意图和恢复日志；单个文件 rename 不等于跨文件原子性。

### 历史变更与失效协议（Q1 单 owner）

拟提供 `task.history.preview({ref,anchor,operation})` → `{previewId,historyRevision,boundary,removedAnchors,filesCapability,expiresAt}`；`operation = edit-last | delete-message | fork | rewind`，分别执行下文规则。`task.history.commit({ref,previewId,requestId,expectedRevision,options})` → `{operationId,status,ref,newRef?,draft?,historyRevision}`；`task.history.operation({operationId})` 查询断连后的确切结果。previewId 绑定当前用户、任务、边界、操作、摘要和短期有效期；不替代用户授权。

`task.history.changed = {ref,historyRevision,operationId,kind,invalidatedAnchors,derivedRef?}` 在持久提交后发布；搜索索引、导航锚点、推荐、标题生成、图像导出同时失效。事件丢失后以 revision 重读，不依赖广播恰好一次。索引有自己的 checkpoint，不把尚未更新的删除结果继续返回；读时用权威 revision/可见性二次过滤。导入、清理、恢复也发布相同失效事实，由原 owner 触发，Q1 不读取其他组私有存储。

历史写与运行/队列/审批互斥。`editing → stopping → previewing → committing → committed`，取消编辑和取消预览无副作用；进入提交后只能请求取消并查询结果，不能暗示操作已撤销。提交后重发另有输入回执，重发失败不得重复历史修改。`conflict/busy/unsupported/failed/recovery-required` 为明确结果。停止必须等待权威终态与队列屏障，不能用墙钟延迟推断。

### 拟公开的中性能力接口

| 端口                                      | owner / 消费方                                 | 最小契约与限制                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `task.history.*` / `task.history.changed` | Q1 宿主；app、Q2–Q7 消费                       | 上述预览/幂等提交/状态查询；core 仅负责通用投影与派生完整性，不点名能力提供者                                                   |
| `task.branches.list`                      | Q1 宿主；app                                   | 当前用户任务族分页、父边界、不可访问父节点占位；不泄露别的用户标题                                                              |
| `task.organize.get/patch`                 | Q1 宿主；app、Q3 通过公开契约                  | `{ref,revision,notificationsMuted,snooze,tagIds,readThroughActivity}`；与已有标题 revision 分开，归档仍走原服务                 |
| `task.attention.snapshot`                 | Q1 宿主聚合；app                               | `{ref,activityRevision,needsResponse,unread,error,running,retention,sourcePresentation}`；保留策略/显示名来自声明，无插件枚举表 |
| `task.recovery.list/continue/status`      | Q1 宿主；app、Q5 生命周期守卫                  | 候选运行与持久输入回执、继续资格、用户动作 token；本机恢复，不重放未知供应商接收状态                                            |
| `history.search` / `history.index.status` | Q1 宿主；app                                   | query、workspaceIds、cursor、generation；命中含 ref/anchor/snippet；coverage、truncated、semanticStatus 独立返回                |
| 通用调度屏障/输入回执/用量观察            | core/宿主公共面；Q1 新执行插件、其他输入提供者 | 不承载“目标”字段；扩原语须证明至少两个真实消费者，复用既有公开契约优先                                                          |
| 文件恢复提供能力                          | Q2 插件 owner；Q1 通过公开贡献调度             | `preview/prepare/apply/compensate/status`，绑定 revision 和 workspace handle；跨插件调用声明依赖并走 peers                      |
| `auxiliary.generate/cancel`               | Q1 宿主；app；Q2 以通用贡献参与                | purpose、profile、scope、generation、requestId、usage；不在平台放分支命名知识                                                   |
| locale / translation contribution         | Q1 app/宿主/壳；各插件自主贡献                 | locale、fallback、namespace、message key/params；插件内容不写进平台字典                                                         |

以上名称为设计提案，未存在的能力不得当现有 API 使用。Q5 负责离开/重启守卫，Q1 不并行定义另一套重启令牌；Q4 负责真实语音引擎和播放生命周期；Q6 提供贡献启用/安装事实；Q7 服务连接仍未连接。

## 2. G01-A：编辑、删除与从消息重试

**价值与对标。** 修正最后一次输入、去掉局部无效历史，不损失其他轮次。R `components/chat/UserMessageEditBox.tsx`：最后一条真实用户消息原地编辑，点编辑不停止；发送才请求停止并等待空闲，取消无副作用，附件只读保留。R `components/chat/useDeleteMessage.ts`：用户消息只删目标；回答删除该真实用户轮的输出，保留其他轮次；运行中的轮次不能删。二者都不是 rewind。更早提问使用分叉后编辑，不暗中截掉后续工作。

**归属/数据/作用域。** app 通用转录动作；宿主历史服务；core 增量修订投影仅在现有协议不足时补。`HistoryRevision{revision,operationId,kind,targetAnchor,hiddenAnchors,replacementInputId?,at}`；编辑草稿在当前用户/任务持久草稿中保存，附件引用校验访问权；删除是逻辑退出展示及后续模型上下文，不承诺抹除磁盘备份。

**入口与流程。** 消息悬停/键盘菜单“编辑并重新发送 / 删除消息 / 从这里重试”；仅最后一条提问可原地编辑，历史提问动作转入“从这里分叉”。编辑区替换气泡，不重复显示原文；Enter 提交、Shift+Enter 换行、输入法组合 Enter 不提交、Esc 取消。重试使用原轮模型/附件快照前先检查可用性，显示将替换的输出范围。

**状态/失败/取消/恢复。** `view → editing → stopping? → preview → commit-history → submit-input → accepted`；停止失败保留草稿与原记录；有待处理输入/审批先让用户处理，不清空队列。历史提交成功、输入未接收时显示“修改已保存，尚未重新发送”，使用同一 inputId 重试提交；接收状态未知先查回执。删除先确认实际影响轮次，失败不乐观清空。文件是否恢复需显式选择、独立预览，不把“修改并重发”默认为覆盖文件；该差异见 OQ1。

**降级/接口。** 不支持历史投影的后端保留复制/分叉；无文件提供者明确“只修改对话，文件保持现状”。发布历史变更给 G05/G03/G27；对 Q4 音频附件只使用已有引用，不重新转写。

**验收。** A1 进入编辑后取消不调用 stop、不改日志；A2 提交时停止未完成不能改历史；A3 删回答后当前轮所有输出不可进入下一次模型请求，但前后轮仍在；A4 编辑提交超时重连查询不会重复输入；A5 附件权限失效保留文字并明确失败；A6 正在落库的输出不被局部删除；A7 修改早期提问只建立新分支；A8 “历史已改、重发失败”可继续且不二次修订。

**实现拆分/拟文件。** 先 `topos-host/src/history/{history-types,history-preview,history-commit,history-operations}.ts` 与镜像 test；core 必要时 `session/history-revision.ts` 和投影/协议测试；再 `topos-app/src/features/conversation/model/history-actions.ts`、`ui/transcript/MessageHistoryActions.tsx`、`UserMessageEditor.tsx` 接真实 runtime；最后宿主 RPC 注册及受影响恢复 BDD。每项先红后绿、核对实际模型请求并变异验证隐藏规则。UX：Q1-01。

## 3. G01-B：从消息分叉与分支导航

**价值/源码。** 保留原任务探索其他方向。R `components/chat/useForkAtMessage.ts`：用户提问复制其之前内容并预填该提问，回答复制到该轮完整结束，不预填；已稳定旧轮可在源任务运行时分叉。R `features/cc-agent/SessionBranchTreeDialog.tsx` 同时有任务族和仅特定引擎支持的内部树导航，不能据此承诺任意后端内部节点切换。

**归属/数据。** 宿主拥有派生任务目录与 `BranchLink{parentRef,parentHistoryRevision,atSeq,role,createdAt}`；core 保持展示批次边界、序号重绑、不解释扩展 payload。新任务有独立身份、运行、草稿、通知/标签关联；不继承临时授权、活跃运行、延期和静音。附件内容经公开存储引用与授权复制/复用，不跨用户。关系由事务登记，失败不发布半个任务。

**入口/状态。** 消息菜单“从这里分叉”；任务标题菜单“分支”。`idle → validating → creating → ready → navigate`，保存草稿先于导航；源任务不停止。分支树是任务族树，当前分支有文字/形状标识；长树分页或虚拟化，不折叠隐藏关键运行状态。点节点导航到独立任务，不偷偷替换当前运行上下文。

**失败/取消/恢复/降级。** 仅允许已持久化且完整物化的边界；不稳定批次拒绝，提示选择已完成轮次。源任务被修改使 revision 过期时重新预览。创建回执未知按 requestId 查，取消已创建任务只关闭面板，不删除。无内部树能力仍可任务族分叉；首条提问复制空前缀、保留草稿，后端不能种子启动时明确不可用。

**接口/验收。** 对 Q3 主任务等特殊可见性用公开 presentation/权限判断，不猜 owner。B1 两种 role 的边界和预填不同；B2 不截断工具展示批次；B3 requestId 重试只生成一个子任务；B4 父任务删除后子任务独立可读，父节点不泄露内容；B5 活跃源任务旧稳定点可分叉但不复制未完成输出；B6 新分支无原授权。

**拟文件/顺序。** 宿主 `history/branch-service.ts`、`history/branch-catalog.ts`（复用 task-seed）；app `ui/transcript/BranchTreeDialog.tsx` 与 history-actions；core `fork-rebase.ts` 仅补必要验证。测试边界→种子事务→UI Wire。UX：Q1-02。

## 4. G01-C：回退对话与文件恢复

**价值/源码。** 撤销选中提问及之后轮次，并在可验证时恢复文件。R `components/chat/RewindPreviewDialog.tsx` 区分运行中/加载/文件清单/无改动/失败；没有恢复点可只回退对话。M `git-snapshot/{gitSnapshotCoordinator,codexFileRewindPlanner,codexFileRestoreExecutor,gitRepoWriteQueue}.ts`：轮次前后快照、按仓库串行、影子保存点、按路径恢复并保持用户 index，线程回退失败时补偿文件。旧 revert 与新 shadow 路径并存，不照搬一种当全部行为。

**归属/数据。** 文件快照及恢复执行归 Q2 现有开发执行插件或新快照插件；宿主只协调通用事务，不能内置 Git 特判。`RestorePlan{providerRef,revision,workspaceIdentity,affectedPaths,baselineDigest,currentDigest,mode,blockedReason?}`；内容和备份在提供者声明存储，宿主只持恢复句柄。path 是受控工作区相对路径；拒绝越界、符号链接逃逸和不可恢复的合并/变基状态。

**入口/状态。** 提问菜单“回退到这里”→预览显示回退范围、文件清单及“仅回退对话 / 同时恢复文件”。运行中先明确停止，再产生新预览，不能拿旧计划提交。`stopping → previewing → ready|conversation-only|blocked → prepared → files-applied → history-committed → done`。prepared 持久保存补偿锚点和事务阶段，重启先恢复事务再开放该任务写入。

**失败/取消/恢复。** 预览失败不提供危险确认；没有快照不说文件已恢复。提交前重验文件摘要，外部编辑导致冲突必须重新预览，不能静默覆盖。prepare 前取消无副作用；apply 期间请求取消需等 safe point，失败执行补偿；补偿失败为 recovery-required，锁住受影响任务写入口，提供重试恢复和查看本机备份，不能报成功。文件成功历史失败同样补偿，审计保留确切阶段。原分支/index 不被重置。

**降级/接口/验收。** 无 Git、无快照、提供者未启用时仍可明确仅回退对话；跨插件调用声明依赖并走 peers，不读插件目录。C1 无快照明确不改文件；C2 预览后外部编辑使提交拒绝；C3 历史提交失败恢复原文件字节和 index；C4 崩溃后恢复阶段不会重复 apply；C5 无权限/磁盘满保留备份和失败范围；C6 恢复文件不能越工作区；C7 运行中停止完成后才扫描；C8 删除消息不触发本流程。

**拟文件。** Q1 宿主 `history/rewind-coordinator.ts`、`history/rewind-recovery.ts`；app `ui/transcript/RewindPreviewDialog.tsx`；Q2 提供者 `src/node/{snapshot-store,restore-plan,restore-transaction}.ts` 及公开 controls/manifest（最终包归属待 OQ2，平台文件不点名）。先故障注入与补偿测试，再 runtime/RPC 接线，最后恢复 BDD。UX：Q1-03。

## 5. G02：目标持续执行

**价值/源码。** 长任务按明确目标推进，可补充、暂停、清除，受实际轮数/token 上限约束。M `goal-host/controller.ts`、D `goal-mode.md`：只调用公共 Session API；真实终态触发下一轮，显式停止优先；普通补充不计目标轮数/预算，不从普通正文或关键词判断完成；模型用结构化 verdict 报 complete/blocked。不是并发预算。

**归属/形状。** 新目标执行插件拥有控制器、提示节、工具、UI、持久状态，平台不新增目标专用按钮或表。`Goal{schemaVersion:1,ref,id,revision,objective,status,limits:{maxTurns:null|positiveInt,maxTokens:null|positiveInt},usage:{turns,tokens:null|number},generation,lastInputId,reason?}`；每个用户/任务一个当前目标，历史保留。插件走公开作用域句柄；BYOK 模型仍可能联网，本机闭环指状态/编排在本机，不承诺离线推理。

**入口/状态机。** 从贡献的输入动作打开目标面板；普通提问不自动变目标。`draft → active → dispatching → running → active|completed|blocked|paused|limit-reached`；waiting-input/approval 是阻塞原因，不能抢占；clear 终止当前 generation 后转 cleared。设置目标先显示真实模型和上限，再明确“开始”；不生成虚构进度百分比。

**并发与失败。** 人工输入/审批/停止 > 自动续跑；普通补充结束后仅在目标 generation 未变、无队列、无恢复守卫、无审批时续跑。Stop/暂停/清除递增 generation，迟到 done 不启动下一轮。只把来源标记为目标的已接受输入计轮数，usage 按稳定调用/输入标识去重；缓存 token 口径复用真实 usage，不加金额。未知用量不得按零处理：设 token 上限时暂停并说明无法核对，防止越限；单轮可超过余量，不能宣称是供应商硬限额。

**取消/恢复/降级。** 暂停先停止未来续跑，当前轮按用户选择停止；清除取消后续目标执行但保留审计。重启恢复为 paused，用户确认后继续，不自动补发。模型不可用保留目标草稿并指向模型来源；未装插件不伪造入口；没有可靠输入终态/usage/队列屏障时不启用持续执行，写明缺接口。

**接口/验收。** 消费 Q5 重启守卫与 Q1 recovery；与其他插件通过声明/peers。D1 三次 done 重放只调度一次；D2 暂停与 done 交错无新输入；D3 普通补充不占目标轮数；D4 有审批不续跑；D5 token 未知不假为零；D6 目标自报完成但普通回答说“完成”不触发；D7 崩溃重启不自动续跑；D8 无提供方不会请求模型；D9 user 输入优先，清除不留孤儿 timer。

**拟文件。** 新插件建议包 `packages/topos-plugin-goal`：`src/{manifest,schema,control}.ts`、`src/node/{controller,dispatch-gate,usage-ledger,recovery}.ts`、`src/surface/GoalPanel.tsx`；发行清单由后续实施授权后纳入，平台只消费声明。公共屏障不足先冻结契约，不创建插件私有宿主通道。控制器 Vitest/变异→公开 controls→贡献 UI→宿主 BDD。UX：Q1-04。

## 6. G03：长对话导航、朗读与图片分享

**对标与价值。** R `components/chat/MessageNavRail.tsx`：真实提问投影为左缘刻度，hover 预览、点击轮次；窄窗无留白隐藏但有替代定位入口；虚拟窗口扩窗后跳转，不能只跳到当前 DOM。`hooks/useMessageNavRailPreference.ts` 管偏好。`MessageReadAloudContext.ts` 明示只在本地伙伴视图供给能力；`useCopyAsImage.tsx` 处理图表/表格/公式块 PNG 与可选纯文本的同次剪贴板写入，标注需会话上下文。全回答导出是 Topos 本稿扩展，不冒称 Cindy hook 已覆盖。

**归属/数据。** app 拥有导航/本机图片渲染；壳提供剪贴板/文件保存端口；朗读由 Q4 语音插件贡献，可选。`NavEntry{anchor,questionPreview,answerPreview,sourcePresentation,at}` 临时派生；用户级 `showMessageNavigation` 偏好；`ImageExportRequest{ref,anchor,historyRevision,selection:block|message,scheme,includeAttribution}` 不持久存图片，除用户保存。本机分享=复制/保存，不生成在线链接。

**入口/状态。** 设置 → 个性化“提问导航”默认关闭；可从对话更多打开“提问目录”。宽屏只显示一套导航；窄窗用目录抽屉替代轨道。`loading → available|empty|failed`；选择锚点→扩窗加载→滚动→聚焦提问，用户滚动中止自动定位；失败留在当前位置并可重试。

图片从内容动作“复制为图片”打开预览，显示选中范围、亮暗主题与缺媒体项；`preparing → preview → writing → copied|failed`，超长内容分页，不静默截断，外链媒体不自动请求。等字体/本机媒体 ready 后捕获；失效 revision 要重建。关闭释放对象 URL；复制失败可保存；没有系统保存端口说明限制。朗读 `idle → preparing → playing → paused|stopped|error`，切任务/用户停止；无提供者隐藏动作并在能力设置说明未连接，不出现无效播放键。

**接口/验收。** Q4 约定 `canRead/read/stop/status` 与 request generation，平台不认提供商；Q3 视图可贡献同一朗读端口。E1 跳到未挂载的早期轮次能加载且焦点正确；E2 历史删除后锚点失效不跳错；E3 窄窗无气泡覆盖且仍可定位；E4 减少动态时立即定位；E5 图像包含真实选区，无隐藏推理/路径/凭据；E6 媒体失败标明缺失不报完整成功；E7 重复点击只一次图像写入；E8 无语音贡献不启动 TTS；E9 语音切任务停止；E10 图像复制与朗读分别验收。

**拟文件。** app `model/{message-navigation,image-export}.ts`、`ui/transcript/{MessageNavRail,MessageDirectory,MessageImageDialog}.tsx`，壳复用/扩公开图片剪贴板能力；Q4 公开语音契约，独立实现播放。真实锚点测试→扩窗 Wire→壳图片字节人工核验，朗读另测。UX：Q1-05、Q1-06。

## 7. G04：任务通知偏好、运行时贡献控制与中断恢复

**源码/价值。** R `features/cc-agent/sidebar/SessionTaskMenu.tsx` 通过 `sessionNotificationMute` 写单任务静音；`TaskRuntimePluginsDialog.tsx` 从声明控制点加载候选与设置并按用户 generation 保护迟到响应；`InterruptedTasksResumeDialog.tsx` 460px 多选面板、关闭零写入、提交前重取仍中断集合、逐任务恢复，窗口/账号单次提示。不是自动重放原消息。

**归属/数据。** 宿主拥有 `TaskOrganization.notificationsMuted` 和 `RecoveryCandidate{ref,runId,inputId,interruptedAt,reason,lastReceipt,canContinue,revision}`，app 展示，原生通知由壳发送；运行时实例控制归各插件公开 controls，平台只列可用声明，不复制控制点清单。偏好持久当前用户+本机+任务；全局通知开关优先，任务静音抑制系统/浮窗/声音提醒但保留未读、审批和错误就地反馈，不替用户批准。

**入口/状态。** 任务菜单“通知 / 管理任务能力”；通知项为开关并显示保存中，未知值不能当已静音。启动或重新连接后有真实候选才打开“恢复中断任务”，任务内横幅保留单个继续入口；默认不选中接收状态未知项。`loading → candidates → submitting → per-item resumed|already-active|blocked|failed`；保留失败行，不因部分成功关闭全部证据。稍后/关闭不改运行。

**恢复语义。** 能接续原运行时按其公开恢复句柄恢复；不能接续时明确新一轮“继续处理”，需要用户确认，持久新 inputId/恢复意图后才提交。原输入已被供应商接收或未知时不重放；未知展示“需要核对”，进入任务查看。重新读取并 CAS 候选 revision，跨窗口同时继续仅一方取得资格，重复请求返回同一回执。用户取消/显式暂停不是异常中断候选。与 Q5 离开/重启守卫共用资格，不创建并行自动续跑机制。

**失败/降级。** 全局禁通知/OS 拒绝时保留任务偏好并显示限制；保存失败还原服务器快照保留可重试。缺候选接口显示读取失败，不当作“没有中断任务”。无贡献控制点显示真实空态；失效插件条目不可写，其他任务能力仍可用。实例配置标明当轮/下轮生效，运行中不可热切的控制等待下一轮。

**验收。** F1 静音后仍保留待授权；F2 两窗口只恢复一次；F3 未知供应商回执不发原输入；F4 主动停止不列入恢复；F5 部分失败仅重试失败项；F6 切用户丢弃旧结果；F7 无控制贡献为空态；F8 恢复未读取成功不隐藏错误；F9 Q5 重启/目标暂停后迟到恢复请求被拒；F10 全局通知关闭不被任务选项绕过。

**拟文件。** host `task-organization.ts`、`recovery/{candidates,continue,recovery-ledger}.ts`、通知调度过滤；app `features/conversation/ui/{TaskControlsDialog,InterruptedTasksDialog}.tsx` 和 runtime 适配；插件自身 controls 接线。Vitest 并发与回执→恢复 BDD→原生通知真机。UX：Q1-07、Q1-08。

## 8. G05：跨任务正文检索与可选语义索引

**源码/价值。** M `localDb/chatHistorySearch.ts` 用全文和可选向量融合，按消息角色过滤、返回邻近上下文，语义不可用退回全文；`embedders/chat-history-embedder.ts` 只在首次启用 cutoff 后增量嵌入，不自动回填旧历史，过滤技术输出与过大正文。Topos 不能因 Cindy 用 SQL 就换存储或新增依赖。

**归属/形状/持久化。** 宿主当前用户的有界历史读取和本机全文索引，app 复用搜索入口；语义提供者为声明贡献，独立存储。`IndexEntry{ref,anchor,historyRevision,role,text,updatedAt}`、`IndexCheckpoint{schemaVersion,generation,workspaceWatermarks,coverage,errors}`；索引是可重建派生数据，原日志唯一权威。首期用现有依赖做分片词项/正文索引，是否需新引擎另行实测，不引 lockfile 变化。

**入口/状态。** 侧栏现有“搜索”增加“任务内容”范围，与命令搜索明确区分；默认当前用户所有有权本机工作区，可筛选工作区/日期/归档。`idle → searching → results|empty|partial|failed`，响应含 coverage、cursor、hasMore、semanticStatus。loading 不先显示零结果；结果展示原文片段和来源，点中后打开 ref 并定位 anchor。无索引显示“正在建立索引”及实际范围，不显示假进度。

**失败/取消/恢复。** query generation 取消旧搜索；分页绑定 generation 与过滤摘要，失效要求重新搜索。每批检查历史 revision，删除/编辑立即从可返回集合排除，后台重建失败不复活旧内容；导入、清理、恢复/权限变化都失效。索引损坏保留原日志可重建，部分工作区失败显示范围和重试，不声称全库完成。切用户释放旧缓存；日志内容不写进查询诊断。

**语义降级/跨组。** 默认关闭；启用前说明会将选定正文发送至配置的嵌入来源，独立确认。没有 BYOK 嵌入提供者显示未连接，全文继续可用；首期不回填既有语义历史，显示开始时间和覆盖范围（与全文覆盖分开）。Q6/Q7 只贡献能力/连接，不能伪造本机向量数据。插件如果消费历史，只经有界公开面，不能读平台目录。

**验收。** H1 未加载任务正文也能命中；H2 当前用户外内容不可见；H3 删除后即使索引任务失败也不返回旧命中；H4 导入后增量可搜、清理后不可搜；H5 断连取消旧 query 不覆盖新结果；H6 语义断线仍有全文且说明降级；H7 截断范围/部分失败可见；H8 搜索跳转不是按易变数组下标；H9 重建取消不损坏原日志。

**拟文件。** host `history-search/{index-store,index-projector,query,index-coordinator}.ts`、`history-search-rpc.ts`；app `features/search/{model/history-search,ui/HistorySearchDialog}.tsx`（按现有模块边界拆 model/ui）；可选语义插件单独贡献。先索引失效及权限 Vitest→源事件订阅→RPC/跳转 Wire→真实数据量基准。UX：Q1-09。

## 9. G06：收件箱与稍后处理

> **已移除**（2026-12-02 用户裁决「收件箱，这个功能不要，删除掉相关代码。」，见 `specs/engine/boundary.md`）：收件箱模式、四区、稍后处理 / 提前取回 / 完成与 `task.inbox.*` 全部删除；`task.attention.snapshot` 只保留普通列表用的 `{ref,tagIds,activityRevision,activityAt}`，`task.organize.*` 不再接受延期与已读位置。下文为历史设计记录。

**源码/价值。** R `features/cc-agent/sidebar/{TaskInbox,SessionSnoozeAction}.tsx`、D `task-inbox.md`：普通列表与收件箱互斥，待处理/进行中/稍后处理/已处理四区；延期持久保存、到期仅重新归类，不启动模型；完成复用完整归档或保留策略。源码中伙伴/计划的特判不可搬入平台。

**归属/数据。** 宿主组织模型，app 通用分区，core 仅供真实运行状态。`Snooze = {kind:'until',at:UTC_ISO,timeZone}|{kind:'indefinite'}|null`；`TaskOrganization{schemaVersion:1,revision,notificationsMuted,snooze,readThroughActivity,tagIds}` 当前用户本机任务；`AttentionFacts` 从公开声明聚合，不读取插件内部。Q3/Q2 提供 `needsResponse/retention/suppressedWhenIdle` 等中性事实，其 owner 解释业务，不由平台识别来源。

**唯一分类判据（按序）。** 删除不可访问→不列；已归档→已处理；有效延期→稍后处理；需要回复/审批/失败/未读→待处理；运行/公开保留跟进→进行中；声明静置不列且已读空闲→不列；其余未归档→待处理。新输入、归档/恢复清延期；新错误/待授权提前唤回（相对 Cindy 的明确设计选择，避免埋没人工阻塞）。到期后按当前事实分类，不重置未读。区内最近活动倒序，稍后按唤回时间升序、无限期末尾；已打开任务变区不强制滚侧栏。

**入口/流程。** 侧栏前后导航行的“收件箱模式”按钮，默认普通列表，切换不丢该模式筛选；任务行/菜单“稍后处理 / 完成 / 取回”。Cindy 默认收起分区不照搬：Topos 四区保留摘要与可见行，列表虚拟化解决数量，不以折叠藏运行状态。稍后菜单显示具体时间，预设打开时锁定 now，自定义只接受未来一年时间，跨夏令时按选定时区解释，提交 ISO UTC；无限期可提前取回。

**完成/失败/恢复。** 无保留约束走原归档事务；有公开保留约束仅读到本轮 activity revision，并从待处理移走，不回收目录；不能获得保留事实时**拒绝危险完成并重试**，不按无约束归档（比 Cindy 文档更保守）。进行中/审批先按既有门禁处理。操作失败保持真实分区；完成当前项只在用户仍停留该页时打开点击时的下一项，否则保留页面。悬停完成按钮冻结位置，显式动作仍立即移出，键盘动作按稳定 ref 执行。

**接口/验收。** 对 Q3 主对话与 Q2 计划绑定只读公开事实；不并造后台作业树。I1 四区由同一投影生成计数与行；I2 延期跨重启/DST 正确，唤回不提交输入；I3 新审批提前唤回；I4 完成保留任务不归档/删目录；I5 无保留事实阻塞不猜；I6 普通/收件箱筛选独立；I7 用户切页后完成响应不导航；I8 位置冻结不执行错行；I9 已读普通任务留待处理直到主动完成。

**拟文件。** host `task-organization.ts`、`task-attention.ts`、`task-inbox-projection.ts`；app `app/shell/{TaskInbox,TaskSnoozeMenu}.tsx` 和 `features/tasks/model/inbox-model.ts`（先复核 app 模块边界确定公开入口）；真机列表重排/键盘，宿主时间可注入测试。UX：Q1-10。

## 10. G07：标签、视图偏好与导航自定义

**源码/价值。** R `features/task-tags/TaskTags.tsx`、D `task-tags.md`：标签独立身份、目录与关联、目录 revision、影响范围预览；列表最多12行滚动；增删关联不覆盖其他标签；排序可键盘操作。M `sidebarSettingsStore{,Core}.ts` 与 R `components/layout/MainLayout.tsx`：owner 隔离的持久导航身份；普通列表/收件箱独立视图偏好。Cindy 文档目前不提供标签筛选导航，Topos 本需求的标签筛选是明确扩展，放列表筛选菜单，不另起侧栏树。

**归属/数据。** 宿主标签与视图存储，app 动态贡献目录决定导航；`Tag{id,name,colorToken,revision,order}`、`TaskTags{ref,tagIds,revision}`、`ViewPrefs{schemaVersion:1,revision,mode,style:'list'|'card',groupBy,sortBy,fields,filters}` 按本机当前用户+模式保存；`NavigationPrefs{revision,orderedContributionRefs,hiddenContributionRefs}` 只存稳定声明引用，不复制插件名与路由。目录最多256、关联最多32、名称trim后1–80字符、忽略大小写判重；这些是设计约束，不能伪造实际标签数量。无默认样本标签，创建前真实空态。

**入口/状态。** 任务菜单标签选择面板（最多12行、可滚动）、管理页内创建/改名/换色/排序/删除；列表标题后名称提示，不只色点；筛选菜单多标签 OR，同其他条件 AND，空选择=不限。显示设置提供列表/卡片、分组排序、字段勾选顺序，收件箱只保留状态分区；“更多 → 自定义导航”可拖排/上下移动和隐藏贡献，设置/搜索/新建保留，隐藏项目可在自定义恢复。

**失败/取消/恢复。** `loading → ready → editing → saving → ready|conflict|failed`；名称/颜色草稿取消不写。删除目录标签先 `preview{tagRevision,associationRevision,affectedCount,token}`，确认后事务解除关联，不删任务；关联变化必须重预览。目录与关联多文档不能用部分写成功冒充事务，崩溃按事务日志恢复。排序 CAS 冲突保留草稿并重读，切用户丢迟到结果。卸载贡献的偏好保留为“当前不可用”，不出坏链接；重装同身份恢复原顺序；未连接/声明版本不兼容不可操作。

**接口/验收。** `task.tags.list/create/update/reorder/delete.preview/delete.commit/attach/detach`；`task.view-preferences.get/set`；`navigation.preferences.get/set`。J1 删除标签不删任何任务；J2 并发关联不会被整组替换丢失；J3 删除 token 影响集合变化失效；J4 分模式偏好不串；J5 目录冲突不覆盖新顺序；J6 贡献卸载无坏路由；J7 键盘排序可完成；J8 无色觉也能读标签名与选中；J9 无标签真实空态。

**拟文件。** host `task-tags/{catalog,associations,transactions,rpc}.ts`、`view-preferences.ts`、`navigation-preferences.ts`；app `features/tasks/ui/{TaskTagsDialog,TaskViewSettings,NavigationEditor}.tsx`、现有 SidebarPluginNavigation 只消费公开配置；所有 test 镜像。事务 Vitest/变异→目录推送→真实侧栏 Wire。UX：Q1-11。

## 11. G27：辅助模型、标题、下一步推荐与分支命名

**源码/价值。** R `components/settings/{AuxiliaryModelSection,SubagentModelSection,TipsSection,WorktreeModelNamingCell}.tsx`：辅助文本有有序首选/回退和健康检查；具体运行端辅助模型另有配置与重启生效；结果结束后预测下一步，工作分支命名开关只影响以后新建。不能把这四项当同一开关或只改 disabled。

**归属/数据。** 标题/下一步由宿主辅助服务；内容压缩与其他用途继续由真实 owner 的声明槽提供；工作分支命名归 Q2 开发插件，不在平台字典/设置固定写入。`AuxiliaryRoute{revision,purpose,profileIds,enabled}`，本机当前用户，引用模型档案不复制密钥；`AuxiliaryCall{requestId,ref?,purpose,sourceHistoryRevision,inputDigest,routeRevision,generation,status,usage}`；自动标题单独保存候选，不覆盖现有手动标题字段。

**入口/触发。** 设置 → 辅助模型按真实用途目录显示，首选与可选回退，测试连接是一次真实低成本调用并写 usage；不能用模型清单存在冒充健康。自动标题在首个完整真实轮结束且无手动名称时触发一次；标题读取优先级：手动 > 真实贡献显示标题 > 自动标题 > 首条提问。S2 原手动标题 revision 保持不变，自动候选有独立 revision，apply 时再检查手动标题。

下一步推荐默认关闭（成本选择），只在正常轮结束、无用户草稿/待确认且偏好启用时调用，结果放输入区下方为建议，点击先填草稿、不自动发送。输入/历史变化或新轮开始取消并递增 generation；迟到结果丢弃。Q2 命名仅在创建前调用，输出经分支格式/冲突校验，失败使用其确定性本机名称，不阻塞创建；不事后重命名用户分支。

**状态/失败/恢复/降级。** `disabled|unbound → ready → testing/generating → applied|failed|cancelled|stale`；独立 usage 按调用标识聚合，不算重复主轮；仅明确可重试且供应商未接受时按配置回退，未知接收不自动二次计费。失败保留旧标题、空推荐和手动路径；无模型给真实未连接与配置入口。重启不自动重放未确认调用；健康状态带时间与 route revision，路由改动后失效。

**接口/验收。** 与 S9/Q5 冻结独立调用 usage/cancel，Q2 通过声明模型槽及 peers 使用。K1 手动命名先于迟到标题结果时不被覆盖；K2 贡献显示名优先保持；K3 推荐不覆盖正在输入的草稿、不自动发；K4 标题/推荐/分支命名各有真实调用与用量；K5 取消后迟到响应不渲染；K6 无模型保留手动能力；K7 分支名无效不执行危险命令；K8 健康失败不保存为已连接；K9 失败回退无重复计费承诺。

**拟文件。** host `auxiliary/{routes,calls,title-generation,prompt-recommendation}.ts`、`model-auxiliary.ts`、`task-title.ts`；app 现有 auxiliary 设置扩用途/连接反馈；Q2 自己的 branch-naming 模块；先 CAS/迟到及 usage 测试→真实终态订阅→设置/输入器 Wire。UX：Q1-12。

## 12. G33：界面语言与本地化错误

**源码/价值。** R `components/settings/LanguageSection.tsx` 用单个选择器，持久化显示语言与有效语言分离，选项由目标支持列表限定；Cindy 另有古典字形/回答风格。本稿不把回答语言当 UI 语言，不承诺未翻译语言或照搬其古典版本。

**归属/数据。** app 通用 i18n、宿主偏好、桌面壳原生菜单/通知；各插件独立命名空间并自带资源。`LocalePreferences{schemaVersion:1,revision,requested:'system'|SupportedLocale,effectiveLocale}`；effectiveLocale 只计算不独立写入。建议首期简体中文、英语与跟随系统，完整集待 OQ3。用户自定义标题、标签、模型正文和外部程序原文不翻译。

**入口/状态。** 设置 → 通用 → 显示语言；回答语言继续位于个性化且无联动。`loading → ready → saving → applying → ready|failed`，内存/持久化/壳同步使用同一 revision；失败回到原有效语言并保留选择。切换不丢输入、当前任务、模态焦点；日期/数字/相对时间用有效 locale，时区沿本机配置，不把 locale 当时区。

**错误/恢复/降级。** 宿主返回稳定 code+安全 params，UI 依字典映射“发生了什么/为什么/下一步”；未知 code 用本地化通用错误+本机详情，不把原异常/私有路径当提示；外部原文独立标明出处且不篡改。资源加载失败回退简体中文；插件 namespace 缺语言回退插件默认语言并在设置说明该能力尚未完整翻译，不显示 key。跟随系统只映射到发行包支持的 locale，切用户重读偏好，不回写旧用户值。离线资源随发行包，不请求 CDN。

**接口/验收。** Q5 提供系统语言/原生菜单同步，Q6 校验贡献字典；平台不存插件专属文案。L1 切换 UI 不改 answerLanguage；L2 持久化失败不显示伪保存；L3 未支持系统 locale 稳定回退；L4 缺翻译不露 key；L5 code 映射不显示 raw Error；L6 自定义名称不被翻译；L7 亮暗/放大字号/窄窗英文不溢出；L8 多窗口同 revision 生效且草稿不丢；L9 无网络仍可切语言。

**拟文件。** app `shared/i18n/{locale,catalog,format,error-messages}.ts` 与 `locales/{zh-cn,en}.ts`，各 feature 从公共 i18n 入口使用；host `locale-preferences.ts`、壳原生菜单适配；插件只改各自资源。先偏好/回退/格式 Vitest→各 feature 迁移→壳 Wire→逐页双语言人工审查。UX：Q1-13。

## 13. UX 通用约定与实施顺序

所有页面为 Operate：首要动作单一，副动作中性；260px 导航、920px 正文轨道、32px 内边距（窄窗16px），设置行16px、最小64px，标题20/500、组标题16/500、标签13/500、提示12px。实现统一复用 antd Button/Input/Select/Switch/Modal/Dropdown/Checkbox/DatePicker 与共享主题 Provider；本轮自包含 HTML 用语义原生元素模拟其几何，**不是**新增产品控件库，也没有联网加载 antd。

每张 HTML 支持 `?scheme=dark|light&state=main|empty|loading|error`；默认真实未配置/无数据空态。main 是明确标注的设计夹具，内容取本轮需求的任务文字，不移植参考产品样本。状态切换只展示初稿，不触发宿主、模型、通知或剪贴板。全部颜色消费内嵌的当前中性语义 token 快照（为满足用户“自包含、内联 CSS”，覆盖常设规则外链 tokens.css 的做法）；实现必须回归真实 token，不能复制快照进产品。

键盘：32px 最小指针区，触控44px；焦点描边可见；Tab 按阅读顺序，Esc 退最上层并回触发器；破坏操作初始焦点在取消。窄窗导航横排/收起但目录入口保留，模态 max-height 视口减32、正文滚动、操作条固定；长中文/英文/路径自然换行，不强行固定高。图稿全实底，满足减少透明；无装饰动效，减少动态时立即跳转。后续产品动画若新增需补静止/进行/完成三帧与减少动态稿。

实施依赖：历史/输入回执与索引失效契约先冻结 → G01-A/B 与 G05 → Q2 文件提供者联调 G01-C；G04 与 Q5 生命周期契约先冻结 → G02；G06/G07 消费同一组织元数据；G27 与 usage owner 冻结独立调用 → 接线；G33 先建框架再迁移各 owner 文案。不得让 UI 先假装能力可用。

测试计划仅列未来实施清单，本轮按用户要求**不跑测试/构建**。未来只跑受影响 Vitest、该包 typecheck/lint、相关 BDD；核心事务与调度做手工变异，断言模型输入、文件字节/索引、作用域与请求次数，不断言文案/颜色。原生通知、图片剪贴板、窗口焦点/减少透明、macOS/Windows 恢复、真实 BYOK 用量和语音分别需真机证据。HTML 截图不能充当这些结果。

## 14. 交付回执

仅在本 `q1-tasks/` 目录写入规格、问题清单和 UX 设计稿；没有修改产品源码、依赖、lockfile、全局设计文件或 git 元数据。该任务最新指令“只写上述目录”覆盖共用回执路径 `slices/q1.md`，因此回执保留本节与 `ux/index.md`。覆盖 G01–G07、G27、G33 设计，未实现任何功能；Q1-01～13 为新屏幕，不冒认旧场景完成。最终静态检查/渲染证据与限制见 `ux/index.md` 的核对回执。

## R25b · G02 撤销裁决（2026-11-29）

用户决定删除整个「持续目标」功能。本节覆盖上文 G02 与依赖计划中保留该功能的旧结论；旧设计与历史引用保留作审计记录，不再作为现行能力或实施要求。

![R25b-01 删除后的输入区初稿](../../assets/r25b/layout-draft.png)

屏幕 R25b-01，v1，2026-11-29；生成脚本未入库。打开对话直接输入普通消息，不显示目标按钮、表单、状态条或占位行，不增加替代入口。删除目标专用插件、控制器、后台服务、工具、持久化恢复和预览；同步移除仅供该功能使用的队列投影、插件信封停止字段及 header 输入扩展位置。其他输入扩展、普通发送/停止及共享运行时能力保留。

原目标文件留在磁盘，不读取、不恢复、不迁移、不删除；不存在目标加载、失败或暂停状态。亮暗、窄窗、长消息及键盘路径沿用现有输入器；无贡献时不留下额外承载行。Q1-04 现行入口与预览撤销，历史预览链接不再是可用入口。实现及验证限制见 [R25b 回执](../../slices/r25b.md)。
