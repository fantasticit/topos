# 当前对话 @ 执行者：独立审查 v4

日期：2026-09-08。审查基线：`965ebbd2`；UX 事前归档提交：`1505080f`。审查对象为该提交之后的未提交实现，包含新增未跟踪源码与测试。主线程在审查期间并行补测试和修复；以下是首次读取实现时的发现，修复后的关闭状态须另有复核证据。

本轮为独立只读静态审查，只写本文件；没有运行真实 Provider、参数探针、Git 写操作或业务测试。已阅读总体架构、v4 design/spec、真实调用链及新增测试，并查看 `m-selected-v4.png`。没有把测试源码的存在当作测试已经通过。评审按 `rules/llm-as-judge.md` 聚焦可证伪的行为，避免以文档详尽或作者结论作背书。

## 总体判断

首次审查不建议直接推送。R1–R4、R7 为必须处理的实现问题；R5 为有明确代码时序的取消风险，需要受控回归裁定并处理；R6 为候选状态反馈缺口。以下原始发现保留用于解释根因，当前状态见第二轮复核。

## 第二轮复核（2026-09-08）

已重新打开修正后的源码与新增测试逐条核对。本轮仍未运行真实 CLI、业务测试或 Git 写操作；主线程报告的测试通过是作者验证，下面的“静态关闭”表示代码与回归断言能够对应修复原始根因，不能替代最终工作树上的测试输出。

| 编号 | 当前状态                  | 修正证据与实际回归                                                                                                                                                                                                                             |
| ---- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1   | 静态关闭                  | `prepareConversationInput` 默认直接使用 `owner.workspace.scope.root`。宿主 `it.each([false, true])` 同时覆盖默认/自定义根，并故意创建 `files` 子目录作错误目标的反例。                                                                         |
| R2   | 静态关闭                  | `routeConversationInput` 先 await preflight 再返回成功；目录与档案在该阶段校验。宿主检查非法目录 RPC error、零启动；前端 `sendLive` 回归检查恢复正文并保留提交目录。                                                                           |
| R3   | 静态关闭                  | 授权改用独立 `createServerJournal`，不再占据 `host.journalOf`。宿主验证不同授权拥有不同 runId，外部执行后新建原生 journal 能保留请求的新 runId。该回归针对共享 journal 根因；未把直接 `journalOf` 断言夸称为完整原生模型运行。                 |
| R4   | 静态关闭                  | 宿主队列信封、前端解析器保留 `externalProject`；`useSessionQueue` 暴露正在编辑的原项；`queuedRecipientsOf` 注入原目录并锁定。组件回归验证展示原目录、输入只读、保存只更新队列正文、不调用新提交。                                              |
| R5   | 静态关闭                  | `settleConversation` 在 `stopping` 未完成时保留占用；`stopFinished` 在 cancel/wait/jobs 链结算后置位。新增 supervisor exit gate 用例检查 cancelled 已保存而真实退出未完成时相位不能 idle。                                                     |
| R6   | 静态关闭                  | 候选 hook 明确区分 loading/failed/ready；request 身份与 fetchToken 同时拦截过期响应。菜单提供加载、错误重试与未配置三种反馈。新增 hook 回归覆盖 pending → reject → retry → ready。                                                             |
| R7   | 静态关闭原始 cwd 错读问题 | `externalFileReferences` 从原工作区/资料库读取，形成独立绝对路径副本，再把转换后的全文交给任务日志与 adapter。新增回归用 A/B 两份同名不同内容文件证明副本来自 A，并验证原文件变化不修改已经生成的副本及路径越界拒绝。排队后的快照时点另见 C1。 |

新增 speaker/重放增量尚有 R8 未关闭，当前仍不建议据此直接推送。

## R8：CLI 未消费新增 speaker 事件，重放丢失回复正文（Major / P1，第二轮新增）

代码证据：`packages/topos-cli/src/commands/replay.ts` 注入 `projectConversationReplay`；插件投影返回 `unknownAgentEvent('topos.external-agent.message', payload)`。但是 `packages/topos-cli/src/view/translate.ts:translateEvent` 的 `$unknown` 分支只产生“收到本端不认识的事件”提示，不读取 payload 中的正文和 Agent。

失败场景：同一份 owner 会话结果日志，在桌面能显示外部回复，在 `topos replay` 中只输出事件名。此前将记录映射为 `assistant.message` 的版本能够走已有 `message.delta/end`，新增 speaker 增量重新断开了 CLI 消费链。

可证伪：对 `replayCommand` 提供包含 `topos.external-agent.result` 的真实日志夹具，检查最终输出包含已记录回复全文及身份，而不是只断言投影事件或 JSON 中存在正文。可给 CLI 选择适合现有视图的投影，或显式接上未知事件翻译；无需运行真实 Provider。

## C1：队列再次读取文件，提交时生成的副本未被使用（新增边界，待设计裁定）

`routeConversationInput` 在入队前已经通过 preflight 生成 `prepared.address.text` 与独立文件副本，但保存到队列的只有原始 `input.text` 与项目目录。队列放行再次调用 preflight，重新读原文件、创建另一个副本。原文件在排队期间修改或删除时，实际读取内容会改变或在已经接受提交后失败，首份副本则无人使用。

若交互承诺“提交时快照”，须保留准备后的内部输入，并处理编辑队列正文时的失效/重建；若采用“放行时读取”，应明确该时点并避免首次无效复制。本条不否定 R7 已修正的跨 cwd 定位问题，单独交主线程裁定。

## 新增 speaker 与日志/重放边界核对

- core 只增加可选的 `projectExtension` 回调，没有写入外部 Agent 专有类型或目录；默认 `replayEvents(records)` 行为与最终重放终态保留，核心仍领域无关。
- 持久真相仍是 `topos.external-agent.result` 扩展事件。`task-execution:finish` 同时写入 `agentName/bodyText/displayText/text`，展示重放读取已记录字段，不从正文猜测说话者；`delivery.ts:projectExternalResult` 仍只投影原始完整 `payload.text` 给模型。界面投影没有修改会话日志或模型投影注册规则。
- 实时 speaker 取任务冻结档案名称，正文只作为 text 数据处理。`applyExternalMessage` 按 runId/messageId 合并、done 冻结，普通原生回复中出现“Codex”不会变成外部身份；新增 reducer 用例覆盖两位执行者的流式合并与原生正文反例。
- 桌面历史入口已注入插件投影；CLI 消费缺口如 R8，不能因两端调用同一个投影函数就认为两端呈现均已完成。

## R1：默认项目目录额外拼接了一层 files（Major / P1）

代码证据：`packages/topos-host/src/external-conversation.ts:executeConversation`：

```ts
const project = await realpath(supplied || path.join(owner.workspace.scope.root, 'files'));
```

`packages/topos-core/src/scope/workspace.ts:WorkspaceScope/createWorkspaceScope` 明确定义 `root` 为沙箱文件根：默认已经是 `<workspace>/files`；自定义工作区直接采用用户所选项目目录。

失败场景：在当前输入框选择外部执行者，不更改目录直接发送。默认工作区实际查找 `<workspace>/files/files`；自定义工作区查找 `<project>/files`。通常得到 ENOENT；若该子目录恰好存在，则在用户未选择的子目录执行。

可证伪：增加真实 `session.submit` 回归，分别使用默认工作区与自定义项目根，省略 `externalProject`，检查授权中的 project/cwd 和实际 supervisor 启动目录。首次读取的宿主测试全部显式传目录，未覆盖此主路径。

## R2：提交提前返回成功，目录失败丢失正文（Major / P1）

代码证据：`external-conversation.ts:routeConversationInput` 启动 `executeConversation(...).catch(...)` 后立即返回 `true`；绝对路径、`realpath` 和 `stat` 校验在后台执行，并排在 `owner.log.append(user.message)` 与 `userTurnFrame` 之前。错误分支只发 `notice` 和状态。

前端 `AppComposer:onSubmit` 在 `onSend` 后把输入框清到只剩执行者；`app-flows.ts:sendLive` 只有 RPC reject 才通过 `compose-prompt` 恢复正文。`local-user` 不生成乐观用户气泡。

失败场景：目录为相对路径、已删除目录或普通文件时，RPC 已成功，原文未落日志、未形成用户气泡、也未恢复到草稿。用户无法直接修正目录并重试原指令。

可证伪：真实 RPC 验证无效目录应返回可识别失败、零 Provider 启动；前端验证失败原文仍可编辑、目录修正后原样重发。档案缺失/停用等可在提交前判断的错误也应沿一致的恢复路径。

## R3：外部授权 journal 泄入后续原生轮次（Major / P1）

代码证据：`external-conversation.ts:executeConversation` 使用：

```ts
const journal = host.journalOf(sessionId, randomUUID());
```

外部收场未释放这本 journal。`host.ts:journalOf` 在已有对象时直接返回旧对象；`run-driver.ts:startRun` 之后虽然生成新 `runId`，再次调用 `host.journalOf` 仍取得旧外部授权 journal。`transcript-rows.ts:insertRow` 把新行插入同 `runId` 的旧行之后，而不是转录末尾。

失败场景：外部首次授权 J → 外部回复 E → 新用户消息 U → 切换另一 Agent 授权或 @Topos 原生回复。新请求/原生回复使用 J，因而被插回第一次授权旁，排在 E、U 之前。原生 `session.run.runId` 与实际帧头 `runId` 也不一致。这不是表现断言，而是消息轮次归属错误。

可证伪：通过真实宿主路由采集“外部 → 不同外部 → 原生”的帧，交给现有转录 reducer，检查新回复归属新用户轮次及原生运行标识一致性。外部授权应拥有独立 journal，或以不误删别人 journal 的方式明确管理生命周期。

## R4：队列编辑会静默丢弃执行目录变更（Major / P2）

代码证据：`ComposerDock:onSend` 调用 `queue.onCommitEdit(payload.text)`；`use-session-queue.ts:onRecall/onCommitEdit`、`queue-commands.ts:updateQueued` 和 `SessionTable.updateQueued` 全部只处理 `text`。宿主 `emitQueue` 的公开快照也只保留 `id/text/at`。

失败场景：原生运行期间把 `@Agent` 消息连同目录 A 放入会话队列，随后点“修改内容”。主编辑器仍显示可更改目录控件，用户改成 B 并保存，但放行时继续执行 A。撤回编辑只恢复正文，显示目录还可能来自其他最近提交，不能代表待编辑项实际绑定。

可证伪：排队 A → 编辑并改 B → 放行，检查授权与任务实际项目为 B；或若产品决定只编辑正文，则界面必须显示并锁定原目录，不能提供无效的变更操作。覆盖原生队列中的外部输入，不应只测外部任务自己的持久追加队列。

## R5：停止状态先于真实退出释放会话占用（Major / P2，需受控竞态验证）

代码证据：`stopConversation` 调 `manager.cancel` 后才 `manager.wait`。`TaskRepository.save` 在保存 `cancelled` 时同步 `notify`；`emitConversationTask → settleConversation` 仅检查 `jobs` 和任务状态，未检查 `current.stopping` 或真实执行完成。因此在提交 job 已结束、Provider 尚在跑时，cancelled 通知可以先删除 `states(host)` 并发出 idle/放行原生队列。

失败时序：旧 Provider 的 `stop()` 仍未完成 → cancelled 通知令会话 idle → 用户立即 @Topos 或换执行者 → 路由看不到旧 `existing.stopping`，新运行先启动。原生执行不参与外部工作目录互斥，可能与旧 CLI 的退出期间写操作重叠。旧 Provider 结束前的最后输出/结果也可能晚于新运行开始。

这条时序由当前调用链支撑，但本审查没有执行模拟回归，不能把重叠副作用写成已复现。建议 fake supervisor 给 `stop/exited` 可控 gate：gate 放开前不得释放会话占用或开始新原生运行；gate 放开后继续正常启动。现有停止测试会立即 resolve stop，覆盖不了该窗口。

## R6：候选加载与失败被折叠为空名单（Minor / P2）

代码证据：`use-external-recipients.ts` 未就绪时 `rows=[]`，`.list()` reject 也保存 `rows=[]`；`RecipientOptions` 不接收加载/错误状态，始终只呈现已有选项和配置入口。

失败场景：读取配置慢或失败时，用户看到的候选与没有外部档案时相同，无法知道是在等待、读取失败还是确实未配置。v4 spec 要求加载、空名单和失败有明确状态与下一步。

可证伪：使用受控 `port.list()` promise 检查 pending、reject、成功空名单三态；读取失败应可重试，未配置应指向配置入口。无需启动真实 CLI。未安装/未登录检查可继续使用既有配置检测入口，但候选不应假称已完成可用性检测。

## R7：跨目录执行的文件引用仍指向原工作区相对路径（Major / P2）

代码证据：`AppComposer:pickFile` 与 `attachment-upload.ts:mentionOf` 生成 `@file{uploads/...}` 等相对于 Topos 工作区文件根的引用；`uploads.ts:saveUploadTo` 明确将上传放到 `<workspaceRoot>/uploads/`。`external-conversation.ts:executeConversation` 只去掉执行者首部，将剩余 `address.text` 原样交给 `submitConversation`；`task-execution.ts:executeInstruction` 使用独立的 `current.directory.cwd`，两个 adapter 继续原样发送 `instruction.text`。

失败场景：用户在工作区 A 上传/选择文件，选择执行者并将执行目录设为 B。Provider 收到的是 `@file{uploads/input.pdf}`，实际 cwd 是 B 或 B 的任务工作树；用户所选文件仍位于 A。目标目录没有该文件时无法读取，有同名文件时存在误读。Git 工作树还明确不复制源目录未提交文件，不能假设工作区上传会自动出现在工作树中。

可证伪：用分离的工作区 A 与执行项目 B，以及两个同名不同内容文件，检查送往 fake adapter 的文件地址/附件确实指向用户所选 A 的文件；Git 工作树场景也应守住。实现可显式解析并记录可用的文件引用，或在外部输入状态清楚限制暂不支持的引用；仅保留漂亮节点不构成文件输入接线。

## 核对后站得住的部分

- 真实接线已存在：`submitUserInput → dispatchInput → routeConversationInput → createConversationSubmitter → ExternalManager → work executor → adapter`，外部地址在主模型检查前分流，不是仅有 UI 芯片。
- `parseAgentAddress` 只识别首部显式地址，拒绝多个执行者和无正文；普通正文中的 @ 不会启动任务。
- 提交器按工作区与父会话串行，并在互斥存储内查找相同档案与项目目录的 conversation 任务，形成独立 Provider 会话，复用时走 `manager.send`。
- 父会话没有被改成外部引擎；外部子会话承载 Provider 记录，父会话结果经扩展事件持久化。`conversationReplayRecord` 只改宿主展示投影，模型仍读取已记录的原始包裹文本。
- 外部运行的初始授权仍展示冻结档案、真实目录、Git 基线和权限；未获授权不能 materialize 工作树或运行 Provider。新增路由没有把 UI 的沙箱选项当作外部 CLI 的强制沙箱。
- 原生已处于 running/needs-input 时的 @ 输入先进入原会话队列，未直接覆盖该原生运行的停止回调。该结论只覆盖已建立运行，不替代 R5 的退出边界验证。
- 执行者更换通过真实 Tiptap mention 节点完成，移除旧地址并保留正文/文件节点；IME 处理在菜单选择之前，Enter/Tab 选择菜单项的路径也有实际接线。
- `useExternalRecipients` 的异步 profiles 响应用请求身份隔离，`useExternalTasks` 也按 port/session 筛选，旧 scope 响应不会直接填入新 scope。
- UX v4 图片、可编辑源、design/spec 和任务记录已在 `1505080f` 归档，早于本次尚未提交的实现；文档如实写“初稿”，没有冒称用户已逐图确认。

## 仍需主线程提供的验证

除各发现的最小回归外，建议补充同一档案首次授权未决时连续发送、取消尚未获得任务对象的提交、外部与原生帧的实际顺序、切换会话期间读取失败/草稿恢复、以及重启后 owner 结果重放的完整行为用例。已有新增测试覆盖基础双 Agent 切换、同 Provider 续作、停止后续作、原生运行中排队和基础编辑器选择，但首次读取的测试尚未守住上述发现。

本记录不构成业务验证通过或推送批准；关闭发现时应附新鲜测试输出与修复代码的再次核对。
