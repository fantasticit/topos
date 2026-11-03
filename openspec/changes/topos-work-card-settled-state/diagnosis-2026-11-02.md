# 2026-11-02 诊断：对话收场后的任务与后台执行状态

## 证据边界与结论

截图显示 A 已完成、B 因图像生成失败而受阻，随后助手给出最终答复。截图未包含右侧活动面板、后台进程列表、运行终态帧或持久工作树。因此不能凭图判定面板仍在转、运行是否以成功结尾，也不能断言 B 是后台作业。用户的「收到已完成中」最像「收纳到『已完成』中」，但目标入口仍需核对。

**已独立复现的根因**：工作项后台作业在主运行结束时仍未退出，Host 关闭插件附件；工作项附件先关闭执行体作用域，再关闭作业。前者使结算回写使用的存储守卫失效，后者取消进程。真实附件上的最小诊断用例得到工作项仍为 in_progress，预期至少应写回 cancelled。这个缺陷能够造成后台作业项长期显示运行中，但截图里的 B 是模型显式标为受阻的条目，不能把该缺陷冒充截图的唯一解释。

## 1. 运行结束时三种状态的去向

工作项状态闭集为 pending、in_progress、blocked、done、failed、cancelled，只有后三者是终态；工作树保存在插件自己的事件流，不在会话日志中（packages/topos-plugin-work/src/types.ts:18-29；src/runtime.ts:261-286）。模型经工作项工具主动更新状态；提示词要求非依赖原因受阻时由模型自行恢复（packages/topos-plugin-work/prompts/50-work.md:9-15）。

Core 在模型循环正常完成、用户停止或抛错之后调用扩展 settle，再发送 run.settled 与 run.finished（packages/topos-core/src/loop/run.ts:228-265,267-300）。扩展收场逐个隔离，起跑成功后会收场（src/composition/agent-extensions.ts:132-142,190-210）。工作项扩展的 settle 只调用 settleWorkPresentation，未执行工作树 apply（packages/topos-plugin-work/src/agent-extension.ts:83-104；src/presenter.ts:333-343,381-390）。所以三种运行结局均不会自动把 self 项的 in_progress、blocked 或 pending 改为已完成；这是上次裁决的明确选择。

卡和活动行读同一个 itemShapeOf：self + in_progress 且本会话已无活运行时显示静态待办形状与「已中断」；blocked 保持「受阻」；非 self 的 in_progress 仍显示「运行中」（packages/topos-plugin-work/src/presentation.ts:34-56,92-107,182-206）。卡头只有存在执行中的项才转，否则有未终态项则显示静态清单，全部终态才显示对勾（同文件 :110-146）。prepare 记活、settle 移出运行标识并重发全部发生变化的卡和活动行（src/presenter.ts:286-299,303-343）。这覆盖了**转录任务列表卡和活动行的展示重算**；前提是收场事件出口仍可用，且宿主保留同一工作区对象上的 presenter 状态（src/presenter.ts:91-106）。

右侧检视列任务分区复用 ActiveDock（packages/topos-app/src/app/composition/ConversationMonitor.tsx:83-95）。活动行的终态 done、failed、stopped 会从当前列表离开，done 仍计入进度；没有活跃行和后台进程时面板整体不渲染，而不是显示一个已完成分组（packages/topos-app/src/features/conversation/model/activity/active-dock.ts:1-15,97-145,187-212；src/features/conversation/ui/activity/ActiveDock.tsx:259-266）。活动面板底部「后台进程」另读 Host 的 session.background.list，不是工作项 JobManager（packages/topos-host/src/background-rpc.ts:58-66,85-92）。Host 能列出已结束进程，App 却有意只保留 running；其余从监控区退出（packages/topos-app/src/features/conversation/model/activity/background-processes.ts:119-137）。运行中才按秒轮询（src/features/conversation/application/activity/use-background-processes.ts:73-89,104-118）。这两种面板均没有「已完成任务历史」分组。

后台作业正常退出为 done，非零退出为 failed，被取消为 cancelled（packages/topos-plugin-work/src/job.ts:132-143）。onFinished 通过 createWorkSettler 对 in_progress 做带 attempt 的条件写回，成功才发结果卡；拒绝不得算完成（src/runtime.ts:397-428；src/settle.ts:216-259,275-323）。然而 Host 在 agent.start 结束后关闭插件附件（packages/topos-host/src/run-driver.ts:480-516），工作项附件按 scope→jobs 顺序关（packages/topos-plugin-work/src/runtime.ts:243-257,521-528）。scope.close 先标记失效，存储的 load/apply 会调用 executorAccess.registered 并被守卫拒绝（src/executor-provider-scope.ts:255-270,335-342,350-359,394-400；src/runtime.ts:310-328,357-385）。jobs.close 再取消并等待作业收尾（src/job.ts:211-235,254-272）。上次 change 的 S1-d 要求主运行结束后后台作业仍可执行，和此路径相冲突；其 tasks.md:47-50 也曾留下晚到帧未核实。

## 2. 候选现象与实验证伪

| 候选                                 | 判断                                                                                                                                                                                                                                                                                           | 文件与行号                                                                                                                                                                                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) 面板仍显示运行中或转圈           | self 项在正常收场后应停转；作业项若仍为 in_progress 会继续转。已复现的作业结算缺陷可令后一种永远持续。截图没有面板，不能直接定案。                                                                                                                                                             | packages/topos-plugin-work/src/presentation.ts:39-56；src/presenter.ts:333-343；src/runtime.ts:243-257                                                                                                                                                |
| (b) 对话过程没有收进「已完成」摘要   | **最贴近用户措辞，但尚不能从截图定案。** 成功轮次中 done+pending+blocked 的卡应收纳，卡上 running 会阻止。其他阻止条件是运行非成功、错误级告示、待处理请求或未冻结过程行。截图里的失败工具若已发 tool.finished，本身是冻结行，不足以阻止；若还有错误级告示或 run.finished 为 error，则会阻止。 | packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx:927-973；packages/topos-ui/src/shared/lib/tool-row.ts:72-95                                                                                                              |
| (c) 作业完成后工作项未回写           | **确认一条可复现路径**：主运行先结束、作业尚悬挂，关闭附件后结算存储失效，工作项留在 in_progress。作业在主运行结束前正常退出的写回路径存在，因此不能概括为所有作业都不写回。                                                                                                                   | packages/topos-host/src/run-driver.ts:480-516；packages/topos-plugin-work/src/runtime.ts:243-249,397-428；src/executor-provider-scope.ts:335-342                                                                                                      |
| (d) 期待完成项留在右栏或后台进程历史 | 当前产品和规格没有这样的可见分组：工作项终态离开活动区，后台进程非运行状态被过滤。若这是诉求，属于新产品行为。                                                                                                                                                                                 | packages/topos-app/src/features/conversation/model/activity/active-dock.ts:135-143；src/features/conversation/model/activity/background-processes.ts:119-137；openspec/changes/topos-background-process-visibility/specs/topos-desktop/spec.md:79-101 |

**临时红例**：在 packages/topos-plugin-work/test/runtime-cleanup.test.ts 临时加入一例，使用真实 workRunContribution().attach、悬挂到收到 abort 的 runner 和可记录 apply 的工作树替身，启动 job 后关闭附件。执行 pnpm --filter @topos/plugin-work exec vitest run test/runtime-cleanup.test.ts -t '诊断：运行结束时尚在执行的作业应能回写结局'，结果 1 失败、2 跳过：expected 'in_progress' to be 'cancelled'。测试已从 HEAD 逐字还原，不在提交中。它验证的是作业关闭路径，并不证明截图中的图像生成工具使用了 JobManager。

**既有对照**：App 的 plugin-card-activity-turn.test.tsx:157-168 已区分 done+pending+blocked（有摘要）与 done+running（无摘要）；active-dock.test.ts:152-162 区分终态离开列表但仍计进进度。App 三份相关用例共 30 条通过；工作项展示、结果卡、附件清理三份既有用例共 24 条通过，均未覆盖上述红例。Host 纵切 work-cards-wire.test.ts 4 条本次未进入运行：发行夹具找不到插件 dist/plugin.js，均报 PLUGIN_LOAD_FAILED；直接构建该插件又因上游 @topos/core、@topos/plugin-node-api 等产物缺失而失败。不得用这组结果声称本工作树真实 Host 纵切已验证。

## 3. 既有规格、语义边界和空白

上次 change 的 proposal.md:17-26,35-38 与规格 specs/work-card-settled-state/spec.md:20-26 明定：self + in_progress 在运行收场后只在展示层降为「已中断」，持久数据仍为 in_progress，下一轮可继续。pending 保持待办；blocked 保持受阻。成功轮次只剩待办/受阻/已中断时可收进过程摘要（同规格 :15-18,68-75）。**模型显式标为受阻的 B 不得自动改成 done**，否则谎报图像交付完成。

规格空白有三处。其一，「已完成」摘要实际说的是**本轮执行过程**结束，并不保证工作树每项完成；当还有受阻项时，这个标题可能被理解为整件事完成（packages/topos-app/src/features/conversation/ui/transcript/TurnProcessSummary.tsx:8-19,35-51；AppTranscript.tsx:946-973）。其二，S1-d 明写后台作业在主运行结束后仍运行并转圈（本 change 规格 :28-32），但当前运行附件的所有权与关闭路径不支持，跨运行作业寿命和结算出口尚需裁决。单纯交换 scope/jobs 关闭顺序最多让取消写回，仍不能兑现后台继续运行。其三，后台进程的 Host API 含已结束条目，App 与现有后台进程规格却要求它们退出活动区；历史入口未定义（openspec/changes/topos-background-process-visibility/specs/topos-desktop/spec.md:41-57,79-101）。

## 4. 后续修复方向（本次不实施）

1. 先取用户所指的确切界面位置，并从同轮帧核对 run.finished.status、错误级告示、任务列表卡最后一帧、B 的 assignee/status、作业结算拒绝通知。若目标是过程摘要，沿 AppTranscript.tsx:927-973 用真实帧序列逐个区分 running 卡、运行非成功、未冻结行、未决请求与错误告示；不要预先改写工作树。
2. 若确认后台作业应跨主运行存活，在 @topos/plugin-work 的运行附件/作业所有权上修生命周期；结算必须使用不随执行体 scope 失效的受控存储出口，并保留 attempt 条件写和拒绝通知。核查 @topos/host 结束后的事件转发。写真实接线用例覆盖「主运行先结束→作业后成功/失败/取消→工作树、转录卡和活动行一致」。具体所有权方案要在语义裁决后定。
3. 若改变过程摘要文案/收纳、增加完成历史，或修回写导致可见状态变化，先按 control/rules/ux-design-workflow.md:9-34 在对应 change 的 assets 中保存 UX 初稿图片并写 design/spec，初稿与规格单独先于界面实现提交。不要将 B 的 blocked 改成 done。
4. 测试应分档覆盖正常完成/用户停止/错误下 self 项持久状态不被伪终结且展示停转；blocked、pending、in_progress 分开；作业在主运行前/后结算分别验证；成功轮次 done+blocked 可收纳，running、错误结局、未决请求不能收纳。做变异检验：去掉收场重发、让 scope 提前失效、把 blocked 当 done，记录红例数并还原。

## 需要用户裁决

1. 「收到已完成中」是指转录本轮的过程摘要、右侧「当前活动」/「任务」分区，还是后台进程历史？请指出截图以外的目标位置。
2. 还有 pending/blocked 项时，「已完成」摘要是否仍表示本轮过程结束？若不接受，应改标题还是收纳规则？B 仍须保持受阻。
3. 工作项后台作业是否必须在主运行结束后继续？正常结束、用户停止、运行错误三种结局是否同一规则？若取消，必须留下 cancelled 终态。
4. 已结束的 Host 后台进程是否需要历史或「已完成」分组？现有活动面板只展示正在运行的进程。

## 真实日志回放（2026-11-02 独立审查续查）

在只读的 `~/.topos/users/local/workspaces/topos/sessions-v2/` 中定位到包含目标任务描述的会话。没有修改本机数据，也没有把消息正文或密钥写入仓库。诊断脚本仅放在 `/private/tmp/topos-replay-probe.mts`，读取原始 JSONL 后调用生产 `replayEvents`、`createServerJournal`、App 的 `applyFrameWith({ replay: true })`、`surfaceRows`、`groupTurns`。这些是**历史投影帧**，不是当时在线帧的逐字节录像。

- 该会话有 414 条事实、13 个 `run.settled`；目标轮次始于最后一条 `user.message`（日志序号 345），结于序号 414 的 `run.settled(status: ok)`。最后一轮有一次 `tool.result(isError: true)`，其余工作项更新工具结果为非错误；该轮末尾的会话 notice 为 `info`。工作项自己的事件流最后两项状态分别为 `done`、`blocked`，没有被改写成完成。
- 全会话历史投影得到 330 个协议事件、92 条原始 App 行、73 条可见行、26 个轮次块（13 个助手块）。目标助手块的 10 条可见行中，9 条符合过程行判据，失败工具行已冻结。
- 逐项检查 `completedProcessRowsOf`：`state=settled`、对应历史 `runStatus=ok`，通过成功判据；`runError=false`；未决请求 0；未冻结过程行 0；本块活动卡 0，条目 `running` 0。因此**没有任何一条收纳判据挡住历史回放**，该块应产生过程摘要。旧诊断所谓错误级 notice 根因被证伪：协议 notice 级别仅有 `info`、`warn`，实盘亦未出现该伪造帧。
- 会话日志封存了工具卡描述，但工作项 presenter 在线重发的键控清单卡帧并不作为完整在线帧流持久化。无法由该日志还原截图时刻清单卡最后一帧，也无法排除在线 `run.finished(ok)` 后宿主发了不入会话日志的 `topos.host.run-failed`。**截图实时状态的具体阻断判据目前未知**；不能把历史回放没有阻断误写为截图已复现。

独立确认的另外两条缺陷与截图判据分开处理：删除运行级错误保护会把 `run.finished(ok)` 后的 Host 失败误收纳；用户停止后 `run.signal` 中止会阻断后台作业的取消结算。这两条均有生产可达的帧形状或运行附件路径与红例，修复不依赖推测截图缺失的在线帧。
