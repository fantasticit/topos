# v7 当前对话执行与文件：独立审查

**最终复查状态（2026-09-08）：R1–R6 均已关闭；本轮限定范围内未发现剩余必须修复项。** 下文保留各次红测与处理过程，最终状态以末尾「第三轮最终复查」为准。作者负责的变异、完整定向门禁及真实网页证据仍须按验收记录完成，不以审查关闭替代这些验证。

审查日期：2026-09-08。基线为 UX 提交 `0f63391dd5298bcb93aca470861da9b8286bc15e` 之后的未提交实现，聚焦 v7 增量。按 `control/rules/git-workflow.md` 和 `control/rules/llm-as-judge.md` 执行，先核范围与清单，再核接线与失败路径。审查者未修改产线源码；经作者明确授权新增 `packages/topos-host/test/external-presentation.test.ts` 三条回归。

## 范围与对账

- v7 改动对应当前对话显示执行过程、生成文件预览/下载、隐藏内部重复会话；未发现另起业务机制或擅自自动合并工作树的范围扩张。
- `ArtifactOrigin.sourcePath` 用于保留已经核验过的源文件位置，是文件预览真实接线所需。源绝对路径没有经 `artifactPublishedEvent` 原样发布给前端。
- `git show --stat 0f63391d` 确认该提交仅含 v7 HTML、三幅设计图、design/spec/tasks；界面实现仍在其后的工作树中，属于事前设计，未把实现截图冒充初稿。
- 审查时 v7 清单只有诊断和设计两项 `[x]`；过程、文件、侧栏与验收四项尚未勾选，与当前工作阶段一致。诊断到实现的代码证据包括 `CodexEvents.item` 原始 observation、宿主呈现器、文件发布器及 `listHostSessions` 持久任务过滤。历史 v1–v6 清单属于此前验收；本轮读取其记录和相应代码接线，不重新运行此前整包测试，不将其等同于本轮新增能力的验证证据。

## 必须处理的发现

### R1 · Major：首次执行崩溃后正文丢失、工具永远未结束

初审代码证据：`external-presentation.ts:text` 对未完成文本仅 `options.emit`；`restoreFiles` 在无 `result` 时直接返回。`task-lifecycle.ts:interruptOwnedTasks` 只删除 `current`、标记 `interrupted` 并结算工作项；宿主恢复没有读取原始文本来补完整展示，也没有为已经落盘的 `tool.started` 补终态。

失败场景：收到部分回复并开始一个工具后宿主退出，首次执行尚未产生 result；新进程回放父对话时仅看到未结束工具，已展示过的部分回复消失。core 的 `run.finished` 是重放本身的结束，不为各工具生成终态。

可证伪证据：回归「首次执行中断后恢复已收到的正文并收束工具」初次运行失败，实际持久帧只有 `tool.started`，缺少预期 `tool.finished/cancelled`。状态：作者已接收，待修复后复查。

### R2 · Major：旧任务文件恢复只读前 500 条

代码证据：初审 `external-agent-runtime.ts:createRuntime` 使用一次 `journal.read(task)` 作为完整恢复输入；`task-journal.ts:read` 固定在 `result.length >= 500` 时停止。

失败场景：单轮超过 500 条记录且结果在后页，`restoreFiles` 判定无结果而跳过全部文件；多轮任务前页已有结果时只补前页，并写 `files-restored` 标记，使后页文件以后也不再补录。

可证伪依据：分页上限及成功标记条件均由当前源码确认。应使用超过 500 条、文件变化位于下一页的宿主恢复用例验证。状态：作者已接收，待分页实现与用例证据。

### R3 · Major：直播中正文在前，重放中工具在前

代码证据：初审 `external-presentation.ts:text` 增量只直播，到 `done` 才记录完整消息；工具 `pending/started` 当场记录。Claude 同一条 assistant 消息先产生文本 delta、再流式生成 tool_use 入参，最后送 assistant 汇总，正好形成这一路径。

失败场景：直播先显示解释文字再显示工具；刷新后先显示工具再显示解释文字。消息内容不一定丢失，但记录顺序改变。

可证伪证据：回归「正文开始先于工具输入时，持久回放保持同一相对顺序」初次运行失败，持久首帧为 `tool.pending`，直播首帧为外部具名消息的 `$unknown`。状态：作者已接收，拟用同 messageId 的持久起始帧固定位置，待复查。

### R4 · Major：生成工具入参期间取消不能收束 pending 行

代码证据：初审 `presentation.ts` 将流式 `content_block_start` 只写入 `pending` Map；`finish()` 只遍历 `tools.keys()`。尚未收到 assistant 汇总中的 tool_use 时，两张表没有交集。

失败场景：Claude 正在生成较长工具入参时用户取消，正常完成回调已经运行，但该工具永远停留在等待入参状态；不需要崩溃即可触发。

可证伪证据：回归「生成工具入参期间取消也会收束等待中的工具」定向运行失败，实际仅有 `tool.pending` 与空消息取消终态，没有工具取消终态。状态：作者已接收，待修复后复查。

## 附带接线问题

### R5 · Minor：外部文件继承资料库删除入口，但删除器只支持 out

代码证据：`library-rpc.ts:deleteArtifactFile` 使用新增的 `deliveredPathOf` 得到 `sourcePath`，随后仍固定将目标转换为相对 `workspace/out` 的路径并调用 `deleteWorkspaceFile`；后者拒绝 `..`。外部源文件若位于任务根或独立 Git 工作树，这条路径必然被拒绝。

处理建议：在已有文件操作验收中确认并明确处理不支持的删除动作；不要为了使按钮成功而放宽到任意绝对路径删除。此项不是预览/下载本身失败，单列为现有操作与新产物来源的契约缺口。

## 核对后成立的部分

- 工具原始观察先进入任务日志，再经组合服务调用宿主呈现器；展示帧只广播到父会话，没有变成主模型要重新执行的工具调用。
- 文件发布使用 `realpath` 后进行目录边界判断，并限制 16 MB；普通父目录及目录链接越界受拒绝。字节进入 BlobStore，源文件不被覆盖，不复制回 Git 原检出目录。
- 最终结果经收件箱持久投递后才发终态；桌面展示标记避免正常完成后的结果全文重复回放。
- 新内部会话不再调用 `host.createSession` 广播；旧会话按 workspace/session 持久任务绑定过滤，固定引擎独立外部会话仍可见。
- 界面记录入口已由 AppWorkspace 经 ConversationWorkspace 接入 TranscriptPane；并非只有孤立组件实现。

## 本轮实际运行

使用仓库 `verification-before-completion` 技能的先证据后结论要求，仅运行新增回归，没有重复整包或全仓测试。

1. `pnpm --filter @topos/host exec vitest run test/review-live-files-probe.test.ts`：第一次 1/1 失败；加顺序回归后 2/2 失败。
2. `pnpm --filter @topos/host exec vitest run test/review-live-files-probe.test.ts -t '生成工具入参期间取消'`：1 条失败、2 条跳过。
3. 用例随后重命名为 `test/external-presentation.test.ts`，并执行 `pnpm exec prettier --write packages/topos-host/test/external-presentation.test.ts`，退出码 0。

以上红测是初审缺陷证据，不是最终验收。作者正在补恢复与顺序实现、文件分页用例和真实界面验收；R1–R4 未取得修复后的新鲜证据前，不建议声称 v7 已完成。

## 第二轮复查（2026-09-08）

复查范围仅为上述修正及真实网页验收暴露的同批接线，没有扩展界面需求。

- R1：原始 Provider 文本与父日志未结束工具由 `external-presentation-recovery.ts:interruptedFrames` 补成持久终态；原回归本轮通过。旧日志兼容的新增缺口另列 R6，不能以原用例通过覆盖该边界。
- R2：`readExternalHistory` 按返回 seq 逐页读到空页，并拒绝不前进的游标；恢复调用已接入该函数。代码层面的 500 条截断已关闭，超过 500 条的完整恢复用例由作者另补，本审查不重复作者正在执行的测试。
- R3：首个正文分片先经 `record` 保存，再发给客户端；后续完整替换使用同一个 messageId。原顺序回归本轮通过。
- R4：`finishActivities` 同时收束尚未进入 tools 的 pending 项，原取消回归本轮通过。
- R5：`artifactRowOf` 对外部源文件返回 `canDeleteFile: false`，表格隐藏删除按钮；`deleteArtifactFile` 在删除之前明确拒绝 `sourcePath` 来源。没有放宽任意路径删除边界，问题关闭。

新增接线核查：

1. 隐藏内部会话后，`listHostSessions` 对父任务补 `hasExternalTasks`，`asSessions` 白名单保留该字段，`useExternalWorkflow` 以该字段识别外部执行入口。状态有完整发送、解析和消费路径，没有依靠已隐藏会话的 engine。
2. `externalReplayFrame` 保留呈现轮次；`applyFrameWith` 先使用外层 replay runId/seq 做网络去重，再以内部 runId 折叠呈现。`groupTurns` 只按该轮次已有明确 speaker 补非文本行，未从正文猜测身份。
3. `PreviewOverlay` 为原媒体类型的取回字节提供带文件名的下载链接；转换预览没有冒充原文件下载。网页 12,694 字节一致、页面异常为 0 的结果由作者提供，本 reviewer 没有重复操作用户浏览器，最终验收需保留作者的实测产物。
4. 单项文件恢复异常在 runtime 中隔离；文件补录失败时不写成功标记。此处只确认新增补录分支，不宣称原有 manager.recover 的所有异常均被隔离。

本轮新鲜验证：

- `pnpm --filter @topos/host exec vitest run test/external-presentation.test.ts`：原三条通过，新增 R6 回归失败，共 3 通过、1 失败。
- `pnpm --filter @topos/app exec vitest run test/features/conversation/model/transcript/external-message.test.ts -t '同一外部轮次'`：1 条通过、2 条跳过，重放归组和网络重复帧去重成立。

### R6 · Major：旧版已投递正文在中断恢复时重复显示并误标取消

代码证据：第二轮 `interruptedFrames` 的 finishedMessages 仅收集 `topos.external-agent.frame` 中 done 的 messageId；v6 完成记录以 `topos.external-agent.result` 保存，不在该集合中。恢复从完整任务日志聚合所有 provider text，因此旧轮次被当作未完成消息生成新帧。

失败场景：v6 已完成一轮，同一持久任务在 v7 追加一轮并意外中断。恢复后旧 result 仍正常回放，同时新增 `old-turn:answer`，相同正文出现第二次且被标为 cancelled。

可证伪证据：新增回归「中断恢复不会把旧版已投递轮次再次生成为取消消息」实测失败；输出确实包含 `messageId: old-turn:answer`、`text: ALREADY_DELIVERED_BODY`、`status: cancelled`。原三条回归同时通过，说明这是新恢复逻辑的旧数据边界，不能靠此前修复覆盖。

当前总体判断：R1–R5 的原始问题已定位到对应修正；R6 尚需修复并复跑此条回归。待作者完成其负责的分页/恢复用例、变异与界面证据后再下最终验收结论。

## 第三轮最终复查（2026-09-08）

- **R6 关闭**：`interruptedFrames` 对完整任务日志的 result 和父会话已投递 result 合并建立已结算 instructionId 集合；聚合未完成正文时排除该集合。旧版已完成轮次不再被重复追加成取消消息，同时仍恢复当前未完成正文。
- **R2 关闭**：新增用例构造 502 条记录，结果位于最后一条，验证读取全部 502 条及游标 `[0, 500, 502]`。已确认真实运行时恢复调用 `readExternalHistory`，没有保留一次性读取的旁路。
- R1、R3、R4 的上轮通过证据仍适用；本轮未重复运行这三条已通过的用例。失败呈现、审计和恢复的函数抽取对照前后保留了原调用次序、条件和错误处理。
- 原轮次只进入呈现折叠；网络重复帧识别仍在解包前使用外层 replay runId/seq。非文本行只采用同轮次已有的明确 speaker，未新增从自由文本识别作者的规则。
- 内部执行会话隐藏、父任务 `hasExternalTasks` 的发送/解析/消费，以及外部文件 `canDeleteFile: false` 与服务端明确拒绝删除的接线继续成立。下载按钮使用实际取回字节和文件名；旧 HTML 的预览、下载与侧栏操作实测由作者留存，不冒称 reviewer 重做过浏览器操作。

本轮唯一测试命令：

`pnpm --filter @topos/host exec vitest run test/external-presentation.test.ts -t '旧版已投递|分页|500|502'`

结果：**2 条通过、3 条跳过，退出码 0**；测试结束时刻在作者开始后续源码变异之前，已通知作者不再并行运行测试。未运行整包或全仓测试，未修改产线源码。

最终独立审查判断：**R1–R6 均关闭，限定增量范围内没有剩余必须修复项。** 可以继续作者负责的变异、门禁和交付记录；本结论不替代尚待执行的提交/推送门禁，也不宣称本机未验收的 Claude Code 真实兼容性已经验证。

## Rebase 与冲突解决后的限定复查（2026-09-08）

复查对象：基于中心仓 `main 6cea824c` 的 `HEAD a9154b56`。开始时工作树干净。本次仅检查冲突解决和最后补充接线，不重跑此前整包或全仓验证。

- `AppWorkspace` 保留主干 `workspaceManagement` 获取与展开传递，以及 `libraryTaskHandler` → `WorkspaceRoutes.onAddFilesToTask` → 资料库 `onAddToTask`；本功能的外部 onboarding、配置端口、当前对话记录入口与固定引擎入口同时保留。
- `ComposerEditorHandle.setText` 保留主干的第二个参数签名；实际文档构建统一经已有 `composerDocument` 和 `segmentsOf`，文件引用与外部执行者引用均可生成对应节点，没有回退为只处理外部执行者的专用解析器。
- 主干已将资料库列抽取到 `library-columns.tsx`，`AppLibrary` 正在消费该列工厂；`canDeleteFile === false` 的限制位于真实被调用的列组件。`library-parse` 已明确保留布尔字段，解析后经表格/树形行进入列组件。下载按钮仍位于实际 `PreviewOverlay`。
- `sessions-parse` 只接受明确布尔 `hasExternalTasks: true`，不把父会话伪装为固定外部 engine，也不接受字符串 `true`。
- `tools/guard-push-review.d.mts` 对照中心仓没有差异，所需导出由主干提供，无重复声明或缺失。
- 对冲突文件检索未发现残留冲突标记；`git diff --check` 退出码 0。
- 已读取三项变异脚本与结果：分别破坏真实宿主观察接线、规范路径核验、pending 取消终态，结果各记 1 条失败、退出码 1、逐字节还原为 true；脚本在 finally 中恢复源文件，并核对 SHA-256。没有把未匹配目标或零失败当作检出。
- 宽窄 UI 检查 JSON 记录 1280 亮色与 430 暗色均无横向溢出、各一个文件卡片和预览、异常数组为空；验收文档明确说明含本地用户内容的截图只保留临时目录，不冒称已提交实现图。v7 清单已完成项与实现、回归、变异记录相符，最终推送/PR 更新仍保持未勾选。

本轮实际运行：

`pnpm --filter @topos/app exec vitest run test/integration/file-delete-ui.test.tsx test/features/conversation/data/sessions-parse.test.ts -t '外部'`

结果：**2 个文件通过，2 条通过、3 条跳过，退出码 0**。它们分别验证删除限制穿过资料库解析到达真实界面，以及外部任务元数据的解析边界。

结论：**本轮冲突解决和新增接线未发现必须修复项，R1–R6 继续保持关闭。** 可执行正常推送门禁；本审查未代替或绕过门禁，也未宣称尚未执行的推送已经成功。

## 编辑器主干兼容补丁的最终静态复查（2026-09-08）

本轮仅复查 `ComposerEditor.tsx` 与 `editor-recipient.ts` 的合并兼容补丁，并核对既有 `recipientOf` 的首地址判据；依作者要求不再运行测试。

- `setText(text, references = false)` 现在实际使用第二个参数，不再只是保留签名。没有执行者首地址时遵循主干的显式引用开关；只有开头除空白外没有其他内容、且第一个引用确为 agent 时，才自动启用引用解析。正文中偶然出现的 agent 引用不会触发该分支。
- `composerDocument` 对每一行独立构建 paragraph，保留连续换行及末尾空段；空行不创建非法空 text 节点。关闭 references 时文本保持字面值，开启时继续使用已有 `segmentsOf`，不另造文件或执行者解析语法。
- `flatMap<JSONContent>` 固定节点类型，mention 的 attrs 与文本节点保持 Tiptap 文档约束。初始化仍使用该函数的缺省引用解析，外部地址恢复接线保留。
- 本补丁补齐了此前「保留主干第二参数」表述中仅签名层面的不足；现在参数语义与分段结构也得到保留。

作者提供的验证结果为 library-task-wire 1 条、composer-recipient 2 条通过；本 reviewer 未重复运行，也不将仍在执行的 App typecheck 记成已通过。

静态复查结论：**两文件补丁未发现必须修复项；此前 R1–R6 关闭状态保持，可在剩余类型检查及正常推送门禁确认后交付。**
