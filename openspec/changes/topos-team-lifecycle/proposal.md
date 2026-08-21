## Why

用户实测报了两条，表面上互相矛盾：

> 1. 发起新的对话，新的轮次里会展示之前没有完成的任务、subagent 等……主对话结束了，其余都应该结束了
> 2. 主会话会主动停止，导致派出去的成员全部被杀了，team 实际运行不起来……所有成员没有结束时，主对话不应该结束

它们不矛盾，是**同一个错的两个方向**：作用域标错了。

- 第 2 条：成员执行的是一条**会话作用域**的工作项，它的中止信号却挂在**运行**上（`composition/member.ts:205` 把 `parent.signal` 接了下去）。生命周期挂在了比事实更低的一层，于是短命的那一层一收场就把长命的那件事杀掉。
- 第 1 条：工作项树是**会话 / 工作区**作用域的持久事实，界面却把它当成**这一轮**的东西画进助手块（`composition/work-publish.ts:107-116` 每次运行重发一帧整树基线，`transcript-work.ts:78` 的行标识不带 `runId`）。展示挂在了比事实更低的一层，于是长命的东西漏进了新的一轮。

骨架那条「**生命周期挂在作用域上，引用只许向上**」两处都被违反了，方向相反。

而且这不是推测，`topos-team-runtime` 里那条自称「端到端已验」的用例
（`packages/topos-host/test/work-executors-wire.test.ts:152`）**在成员被杀的情况下照样绿**——它断的是
`TERMINAL.has(target.status)`，而 `cancelled` 也在那个集合里。实测把它换成
`expect(target.status).toBe('done')` 之后：

```
【探针】工作项终态 = cancelled  terminalReason = "成员以 interrupted 收场"
【探针】黑板 = [{ "by": "撰稿", "topic": "w1", "content": "\n\n（未正常收尾：成员以 interrupted 收场）" }]
```

顺带挖出三条同族的账，一并在本 change 里还：

- **迟到帧串进下一轮**。成员那三帧与收尾的 `work.delta` 必然在 `run.finished` 与 `status: idle` **之后**才发，且带着**上一轮的 `runId`**（实测帧序在 §A2）。这是第 1 条抱怨的一条已证实机制，与 `topos-memory-plugins` 修掉的「产物串」（`composition/agent.ts:367` 加 `payload.runId !== run.runId`）是同一个病。
- **`writable` 是一句假话**。`memberAgentConfig`（`composition/member.ts:114-163`）不裁工具表，而 `policy.mode` 在工具面只有一个消费者（`tools/bash.ts:288`）——`Write` / `Edit` 从头到尾不问模式（实测：`policy.mode = 'read-only'` 下 `Write` 返回 `ok: true` 并真的落了盘）。团章里那个「（可写）」标记（`composition/team-prompt.ts:44`）因此在骗模型。
- **孤儿回收对作业与成员是结构性空转**。`orphanJobsOf`（`work/job.ts:220-227`）要求 `item.lifecycleId !== undefined`，而全仓**只有子代理账本**写这个字段（`subagent/registry.ts:404`）；`work_create` 建出来的项（`tools/work-tools.ts:280-290`）永远没有它。于是「宿主重启后正在跑的活怎么办」这条路今天是断的。

## Intent

把**成员的生命周期从运行层挪到会话层**，把**运行的收场条件从「模型没话说了」改成「模型没话说了且这次派出去的人都回来了」**，并把两条已证实的跨轮次泄漏（迟到帧、整树基线进转录）堵上。

`run.settled` / `run.finished` 的**形状不变、时机变严**；协议不抬版本。

## Scope

- core：`composition/member.ts`（信号来源、工具面裁剪）、新增 `team/member-registry.ts`（会话级在飞名册）、`composition/agent.ts`（收场时等成员，与 `settleSubagents` 并列）、`composition/work-publish.ts`（基线帧标注）、`work/executors.ts` + `work/reclaim.ts`（`lifecycleId` 落项、孤儿判定放宽到所有有执行体的 assignee）。
- host：`run-driver.ts`（`dispose` 时机、会话级帧通道）、`work-executors.ts`（登记册接线）、`host.ts`（`interruptSession` 连带掐成员）。
- app：`transcript-work.ts` / `transcript-model.ts` / `transcript-member.ts`（迟到帧按 `runId` 归位、基线帧不建行）、`AppTranscript.tsx`（任务列表与 TeamBoard 并排）。
- 提示词：`prompts/35-team.md`。

**不碰**：`work/store.ts` 的两条流与可见性判定、`team/authority.ts` 的编排权、D5「结论只走黑板」。

## Approach

### A. 复核结论：那条链哪一步对、哪一步错

给出来的链**每一步都对**，只有一处措辞要修正，另有两处要补。

| 你写的                                                                | 复核                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `work_update → in_progress` 触发执行体                                | ✅ 挂点是 `composition/work-dispatch.ts:85-87`，判据是「这一次**进入**进行中」而非「落盘后是什么状态」                                                                                                                                                                                                                                                              |
| `work-executors.ts:130` 的 member 执行体                              | ✅ 实际行号是 `:132`（`job` 在 `:128`），内容一致                                                                                                                                                                                                                                                                                                                   |
| 刻意不 `await done`（`:139-143` 的注释）                              | ✅ 实际是 `:136-142`。契约写在 `work/executors.ts:148-155`：「返回的 promise 只表示**起没起来**」                                                                                                                                                                                                                                                                   |
| `member.ts:205` `beginRun(session, { signal: parent.signal })`        | ✅ 逐字如此                                                                                                                                                                                                                                                                                                                                                         |
| 主 agent 循环收场 → `run-driver.ts` 的 `.finally()` → `run.dispose()` | ✅ `run-driver.ts:658-663`，而且它还多做两件事：`dropJournal`（`:661`）与 `sessionCtx.dispose()`（`:663`）                                                                                                                                                                                                                                                          |
| `run.ts:76` `controller.abort(CONTEXT_DISPOSED)` → forward 给每个成员 | ⚠️ **措辞要改**。`run.ts:62` 的 `forward` 是**外→内单向**的；`dispose` 的 `teardown`（`:74-77`）掐的是**本运行自己的** controller，而成员是在 `beginRun` 里把父运行的 `signal` 当 `outer` 接下去的（`member.ts:205` → `run.ts:61-69`）。所以传播路径是「父 run 的 signal 被 teardown 掐 → 成员 run 的 forward 监听器触发 → 成员 signal 中止」。结论一样，机制多一跳 |
| 所有在跑的成员当场被杀                                                | ✅ 实测（§A1）                                                                                                                                                                                                                                                                                                                                                      |

**要补的第一处：`sessionCtx.dispose()` 不参与这件事。** 成员的会话上下文挂在**工作区**下（`member.ts:203` `openSessionContext(parent.session.workspace, ...)`），不是挂在团长会话下。所以团长会话被 dispose 不影响成员——**信号是唯一的杀手**。这一点对方案设计很关键：把信号摘掉就够了，不必重排上下文层级。

**要补的第二处：子代理这条路已经修过同一个 bug，而成员没跟。** `composition/agent.ts:726-731`：

```ts
} finally {
  // **先把人等回来，再摘钩子**：摘了之后就再没有人排空收件箱了。
  await settleSubagents(run, subagents);
  combineDisposers(...attached)();
}
```

`settleSubagents` 的文件注释（`agent.ts:713-720`）逐字写着不等的后果：「子会话继承了父运行的中止信号，宿主一 `run.dispose()` 它就变成 `interrupted`、`summary` 为空」。**成员一字不差地踩了同一个坑**——全仓没有 `settleMembers`，也没有任何在飞成员的名册（`grep waitFor` 只命中子代理那一份）。

#### A1 · 实验：成员被父运行掐死

临时用例（已删），`createMemberStarter` + 假传输层，在第一块 chunk 吐出后触发 `run.dispose()`：

```
【探针】成员收场： {"status":"interrupted","summary":"我正在干活","reason":"成员以 interrupted 收场"}
【探针】父信号 aborted = true reason = CompositionError: 运行 r1 已关闭。
【探针·对照】父运行不 dispose 时：{"status":"completed","summary":"我做完了"}
```

`work/settle.ts:87-92` 把 `interrupted` 映射成工作项的 `cancelled`——**这是正确的映射**（被撤回不是失败），错的是"被撤回"这件事本身。

#### A2 · 实验：迟到帧带着旧 `runId` 落进下一轮

在 `work-executors-wire.test.ts` 的真机路径上挂一个 attach 过的监听器，记信封顺序：

```
status:running
frame:run.started@seq1@5fa86044
...
frame:member.started@seq9@5fa86044
frame:message.delta@seq11@5fa86044
frame:run.finished@seq13@5fa86044
status:idle                       ← 运行已经报完终态、界面已经落回空闲
frame:member.status@seq14@5fa86044
frame:member.report@seq15@5fa86044
frame:work.delta@seq16@5fa86044
```

三帧在 `idle` **之后**到达，带着**已经结束的那次运行**的 `runId`。链路后果逐条可推：

1. `host.ts:236-241` 的 `emitFrame` 取的是**当前 journal** 的 `runId`（此刻已 `dropJournal`，为 `undefined`），于是 `session-table.ts:84` 那条「换了运行就重置序号集」的分支被跳过，三帧照发；
2. 若用户已经发出下一句，新 journal 从 `seq 1` 起，`seq 14/15/16` 不在集合里，**照样放行**；
3. 客户端 `transcript-model.ts:200` 的 `fresh = runId !== state.seenRunId` 判成真 → **清空 `seen`** → 行被 append 到转录末尾 → `groupTurns`（`transcript-model.ts:777-792`，按 `role === 'user'` 分块）把它归进**新的那一块**。而且 `seen` 被清空之后，本轮真正的重复帧（续传重发）会再渲染一次。

这与 `composition/agent.ts:344-366` 记着的那次「任务 b 显示任务 a 的产物」是**同一条纪律的第四个落点**：那里的修法是 `agent.ts:367` 的 `if (payload.runId !== run.runId) return next();`。今天这条纪律有三个落点（产物收录、工作项注入、记忆注入），**发布器与整个转录层都不在其中**。

### B. 问题 1（轮次隔离）的根因：三条独立成因，不是一条

调查（含 `packages/topos-app` 全量 `runId` 用法）得到的结论是：**转录 state 里没有「轮次」这个维度**，`runId` 只干三件事——帧去重的作用域、拼 React key、喂诊断台账（`run-ledger.ts:1-18` 自述）。没有任何一处按 `runId` 过滤工作项 / 子代理 / 成员卡。

三条成因，按确定性排序：

1. **迟到帧**（§A2，已实测）。上一轮派出去的成员 / 作业在这一轮期间才发帧，落进新块。
2. **每轮重发整树基线**。`composition/work-publish.ts:97` 的 `baselineSent` 是**按运行**的（发布器随 `createToolSuite` 一次运行造一份，`composition/tools.ts:544-548`），于是每一轮第一次读写工作项都会重发一帧 `reset` 快照。快照内容是 `work/store.ts:255-259` 的 `visibleItems()`：本会话流碰过的**全部**（同会话跨轮次 100% 保留）**加上所有 `scope: 'workspace'` 的项（跨会话可见）**。客户端 `transcript-work.ts:19-25` 的 `resetRows` 只解决了"跳位置"，没解决"还在"。
3. **跨会话**那一半只对 `scope: 'workspace'` 的项成立。`work_create` 的缺省是 `session`（`tools/work-tools.ts:284`），子代理容器也是 `session`（`tools/subagent-tools.ts:115`），所以「发起新的对话」看到旧东西必须是模型显式提升过作用域，或者是成因 1。

**判断：主因是 1 与 2，都是「宿主 / 发布器发了不该发的」，不是纯粹的界面没隔离。** 界面那一半（行标识不带 `runId`：`transcript-work.ts:78`、`transcript-model.ts:568`、`transcript-member.ts:30`）是**放大器**而不是根因——因为工作项树**本来就该跨轮次存在**（骨架第 7 条：工作项树是清单、后台作业、跨会话任务的同一个机制）。

**因此这两条抱怨的分界线是：**

- 「新轮次不该看见旧轮次的**残留**」——对的，要修；修的是**流水**（转录）里不该出现别的轮次的事件。
- 「旧轮次的成员不该在旧轮次收场时被杀」——也对，要修；成员是**状态**，状态本来就跨轮次。

一句话：**流水里放事件，面板里放状态**。今天把状态（整棵工作项树）画进了流水，又把事件（迟到的成员帧）串错了轮次——两头都错在同一处分类。

### C. 成员的生命周期该挂哪一层

按骨架推，不凭直觉：

1. 成员执行的是一条**工作项**。工作项的作用域是 `session` 或 `workspace`（`work/types.ts`，design §11「这一个字段区分 todo 与 task」）。
2. `run` 是四层里最低的一层，design §2 写着它是「一次任务 + span 树」。团长的一次运行与成员执行的那条工作项**不是同一次任务**。
3. 「引用只许向上」意味着：一个对象的生命周期只能被**它自己所属的作用域或更上层**终结。把成员挂在团长的 `run` 上，等于让一个 `session` 级的事实被 `run` 级的作用域终结——**方向反了**。

**结论：成员的中止信号挂在「这条工作项所属的作用域」上。**

- `scope: 'session'` 的项 → 挂**会话**。会话被归档 / 被移除时级联（`session-table.ts:146,154` 已经有 `record.abort?.(reason)` 这条路，今天它只掐当前运行）。
- `scope: 'workspace'` 的项 → 挂**进程实例**，靠 `lifecycleId` + 孤儿回收兜住重启（与作业同规矩）。

**这正是 `job` 那条路的做法，成员没照抄。** `work/job.ts:163,179` 每条作业自己建一个 `AbortController` 并把它交给 runner，**从不接 `run.signal`**；持有者靠 `lifecycleId` 记账，重启后由 `orphanJobsOf` 判孤儿。成员这条路把两样都跳过了：接了 `run.signal`、不记 `lifecycleId`。

（作业那条路今天也只对了一半：`JobManager` 实例本身是按运行造的（`host/work-executors.ts:106`），`cancelAll` 与 `cancelJobsOnCascade`（`work/cancel-on-cascade.ts:39`）**全仓零生产调用者**，于是级联取消只改状态、不掐进程。本 change 顺手把这两条接上。）

### D. 运行的收场条件：拆成两件事

今天的收场判据（`loop/run.ts:71-84` 的 `runTurns`）是：模型这一步不欠工具结果，且 `state.claim()` 交不出新输入。宿主给的 `claim` 是缺省的一次性源（`loop/state.ts:50-57,66` 的 `oneShotClaim`，`run-driver.ts:644` 只传 `input`）——**所以运行的收场条件就是「模型不再调工具、也没人再说话」**。与"有没有人在替它干活"完全无关。

**要拆的两件事：**

|                      | 今天                        | 改后                                            |
| -------------------- | --------------------------- | ----------------------------------------------- |
| 「模型这一轮说完了」 | `runTurns` 返回             | 不变                                            |
| 「这次运行结束了」   | 同上，紧接着 `run.finished` | `runTurns` 返回**且**本次派出去的成员都落了终态 |

落地手段用**既有接缝**，不新造：`agent.start({ claim })` 的 `claim` 源。给它一个「等成员」的实现——

- 没有在飞成员时立刻返回空（行为与今天逐字相同，老路径一个字节不变）；
- 有在飞成员时**等到下一条成员落终态**，然后交出一条模型可见的**唤醒事件**。

唤醒事件的正文是「工作项 `w1` 已进 `done`，去黑板按 `topic=w1` 取」——**不是结论本身**。这一条是硬约束：D5（`topos-team-runtime/design.md`）裁决了「成员的结论不走父子直连通道」，把结论塞进 `claim` 等于把收件箱换个名字重开一遍。唤醒是**信号**，不是**管道**。

`prepare()`（`loop/turn.ts:80-83`）会把认领到的输入落进会话日志，所以「模型可见即已记录」自动成立——**不需要在投影时拼任何东西**。

**`run.settled` 的语义怎么办。** 它今天在 `loop/run.ts:259` 发出，位置在 `runTurns` 之后、`settleSubagents`（`agent.ts:729`）**之前**——也就是说**今天它就已经是「模型这一轮说完了」而不是「运行彻底结束了」**：子代理还在飞的时候它就写进日志了。改后 `claim` 源把 `runTurns` 挡在那里，`run.settled` 自然变成「运行彻底结束了」。**字段一个不动，时机变严**。

**协议不抬次版本。** 成员那三帧（次版本 12）已经能回答"谁在跑、回来没有"，界面据它画 TeamBoard；`notice` 带结构化 `code` 是本仓「说得出口」的既有形状（`WORK_DISPATCH` / `MAX_TURNS_REACHED` / `RUN_UNCONFINED_CODE`）。真要给"模型说完了、还在等 N 个人"一个专用事件，那是下一次的次版本，不是这次。

### E. 界面这段时间显示什么

**相位不加新档。** `SESSION_PHASES`（`host/types.ts:1`）是 `idle | running | queued | needs-input | error`。这段时间的语义是**「还在跑，但在等别的东西」**——而 `needs-input` 的注释（`app/run-phase.ts:3-19`）逐字写着这正是它那一档存在的理由，且 `runInFlight` 已经把它算进忙态。给成员再开一档会让 `runInFlight` 的两个消费者、`ComposerDock.tsx:75`、会话行、状态信封全部跟着改，而它们要问的问题只有一个：**忙不忙**。

所以：**相位仍是 `running`，圆钮仍是停止钮（转圈）**。"在等谁"由转录里的 TeamBoard 回答——那正是本轮把它从侧边面板挪进转录内联卡的收益。

**用户此刻按停：掐成员。** `host.ts:616-620` 的 `interruptSession` 今天只 `run.abort(USER_STOP_REASON)`；改后它要连带 `members.cancelAll(USER_STOP_REASON)`。理由：用户按停的语义是「这件事别干了」，留下成员等于"停了但还在烧钱、还在改文件"。成员的终态因此是 `interrupted` → 工作项 `cancelled`（`work/settle.ts:91`），口径与今天一致——区别是**这一次它是一个真的决定**，而不是一次收场事故。

### F. 谁把运行推到 settled；关客户端 / 宿主重启

**谁推：还是 `runAgentLoop` 自己。** `claim` 源挡在 `runTurns` 里，所有成员落终态之后它交出空表，循环自然退出，`gate.settle` 照旧只发一次终态（`loop/run.ts:8-9` 的闭锁不动）。**不引入第二个收场者**——「恰好一个终态事件」那条铁律的全部价值就在于收场只有一条路。

**关客户端**：不影响。成员跑在 sidecar 进程里，客户端只是断开监听；重连时 `attach` 重放帧积压（`host.ts:250-269`）。

**宿主重启**：进程没了，成员也没了，树上留下写着 `in_progress` 的项。这正是 `lifecycleId` + 孤儿回收要管的事，而**那条路今天是断的**：

- `orphanJobsOf`（`work/job.ts:220-227`）要求 `item.lifecycleId !== undefined && !== 当前实例`；
- 全仓**只有** `subagent/registry.ts:404` 写这个字段；
- `work_create` 建出来的项（`tools/work-tools.ts:280-290`）永远没有它。

所以本 change 必须补两条，否则「重启后怎么办」在成员这一侧无解：

1. **派发的那一刻把 `lifecycleId` 落到工作项上**（挂点是 `composition/work-dispatch.ts` 那一层，与"真的进入进行中"同一次判定，不另开第二处）；
2. **孤儿判定从「只认 `job`」放宽到「认所有有执行体形态的 assignee」**——`work/executors.ts:47` 的 `DISPATCHABLE_ASSIGNEE_KINDS` 就是那份清单，直接用它，不再手写第二份（那正是 `executors.ts` 第 2 条纪律的形状）。

写锁（`host/write-lock.ts`）是**内存**的、按 `sessionId` 记的，进程重启即全清，不需要额外处置；会话锁（`held-locks.ts`）已有 `releaseAll` 与接管路径，同样不动。

### G. 提示词

`prompts/35-team.md:36` 那句——

> 状态还没变就是他还在跑：**没有等成员的入口**，别拿空转的工具调用去凑时间……没有别的活就把已经派出去的事说给用户听，下一轮再看那一项的状态。

**在新设计下不成立，必须改。** 改后的事实是：模型说完话之后运行不会结束，成员回来时它会被**唤醒**并拿到一条"某项已进终态、去黑板取"的输入。要写清三件事：

1. 不必空转，也**不必**"下一轮再看"——它会被叫醒；
2. 醒来拿到的是**通知，不是结论**，结论仍然要 `blackboard_read`（D5 不动）；
3. 想在派出去之后**先做别的**仍然可以，唤醒不打断它手上的活（唤醒发生在它这一轮说完之后）。

**变异检验的着力点**：把改后那句删掉，要有用例红。提示词正文进不了断言时，判据落在"成员收场之后模型真的又被请求了一次"——`transport.requests.length` 是有区分力的那一层。

### H. `writable` 是一句假话（与本 change 同批）

四条待答问题的答案：

**H1 · `writable` 怎么落地：两者都要，但**主力是白名单**、且要分清各自守什么。**

- `policy.mode` 在**工具面**只有一个消费者：`tools/bash.ts:288` 的 `assertConfinedPolicy`。`Write` / `Edit` 的判定链（`tools/fs-write.ts:56-80`、`tools/fs-edit.ts:107-157`）只问两件事——路径在不在工作区边界内（`tools/guard.ts:37-65`，依据是 `policy.workspaceRoot`）、这次运行有没有读过这个文件。**一个字都不问模式。**
- 实测（临时用例，已删）：

  ```
  policy = { workspaceRoot: <tmp>, mode: 'read-only' }
  Write → {"ok":true,"output":"已写入 …/x.txt（8 字符）。"}
  盘上 = "只读模式写进去的"
  ```

  注意这条**不止影响成员**：`run-driver.ts:617/623` 把用户在 composer 里选的沙箱档写进 `deploymentMode` 与 `approvedMode`，所以**用户选了「只读」的普通会话，模型照样能 `Write`**。`createDefaultTools`（`tools/registry.ts:128-141`）无条件注册 `createWriteTool` / `createEditTool`，注册期也不看模式。全仓没有任何一条用例断言「`read-only` 挡得住 `Write`」。

- 给 `Write` / `Edit` 加 `policy.mode` 闸是**该做的**——它把「只读」从"一句话"变回"一条判定"，且判定只有一处。影响面确实大（所有只读子代理、所有只读会话跟着变），但那个"变"正是把一个今天不成立的承诺变成成立。
- **但它单独不够。** 一个 `writable: false` 的成员今天端着**全套 17 个工具**（实测清单在 §H2），包括 `work_create` / `blackboard_write` / `artifact_publish`。`writable` 只说文件，工具面是另一回事。
- **两条各守各的**：模式闸守"能不能改工作区文件"，白名单守"这个专家该有哪些能力"。合成一条的话，第一个既只读又需要 `Bash` 的专家就无处安放。

**H2 · 走白名单：成员该继承哪些工具**

与子代理**同构**，抄它的既有做法：

- `composition/subagent-suite.ts:73` 的 `inheritedTools` = 「父代理**实际装着的**那批工具」，装配在 `:195/:210-221`；`:218` 的注释记着不交这一份的实测后果：「只读的 `researcher` 拿到了全套 17 个工具，含 `subagent_start` 与 `Write`」。
- 真正裁剪在 `composition/subagent.ts:181-183`（按 `expert.toolNames` 过滤）与 `composition/agent.ts:640` 的 `expertScoped`（出口上再过一遍，实现在 `:710-719`）。
- 成员这一侧的缺口是：`memberAgentConfig`（`member.ts:114-163`）**既不设 `tools` 也不设 `expert`**，于是 `expertScoped` 在 `agent.ts:711-713` 直接原样返回。`TeamMember.expert` 全仓只有三个读取点，一个都不碰工具：`member.ts:213`（事件载荷）、`team-prompt.ts:45`（提示词名单）、`composition/team.ts:65`（装配期校验专家存在）。

实测（临时脚本，已删）——成员「审阅」`{ expert: 'reviewer' }`（`assets/experts/reviewer.json:4` 的白名单是 `["Skill","Read","Glob","Grep"]`），`writable` 缺省为假：

```
deploymentMode = read-only ; config.expert = undefined
tools(17) = ["Skill","Read","Write","Edit","Glob","Grep","Bash","work_create","work_update",
             "work_query","work_waive","blackboard_write","blackboard_read","blob_read",
             "artifact_publish","artifact_search","artifact_read"]
团长(对照) tools(20) = 上面 17 个 + subagent_start/ask/wait
```

成员相对团长**只少了三个 `subagent_*`**（身份闸门挡的），专家白名单一个都没裁。

**因此：`memberAgentConfig` 要照 `childAgentConfig` 的形状补两件事**——把父代理实际装着的那批工具当裁剪源交下去，并按 `TeamMember.expert` 解析出的专家设 `expert.toolNames`。**两道闸方向不同、都要有**：身份闸门挡的是"成员不该有的权力"（`subagent_*` / `team_start` / `team_create`），白名单挡的是"这个专家不该有的能力"。

顺带一条要写进去的实话：`topos-team-runtime/tasks.md:71` 那条 `9.2「成员的工具面按它的专家白名单裁」`**打的勾是假的**——`member.test.ts:126-141` 断的是身份闸门挡掉的那五个工具，与专家白名单无关；全仓没有一条用例测这件事。

**H3 · 要不要与生命周期改动同一批做：要。**

三条理由：

1. 改的是**同一个函数**（`memberAgentConfig`）。分两批等于把它改两遍，且中间那一版是"活得更久的假只读成员"；
2. `writable` 今天是提示词里的一句假话（`team-prompt.ts:44` 给可写的标「（可写）」、只读的**不标任何东西**，于是模型只看到一个专家名），而本 change 让成员活得更久、跑得更完整——**假话的暴露面会一起变大**；
3. 本 change 已经要动成员的信号与收场，工具面的变异检验（"改坏白名单要有用例红"）可以和它共用同一批夹具。

**唯一要分刀的是「给 `Write`/`Edit` 加模式闸」**：它的影响面越出团队，且会改变所有只读会话的行为，值得单独一刀 + 单独的变异检验，但**必须在同一个 change 里**（否则成员白名单一上，这条洞就再也没人记得）。

**H4 · `runtimeWritableRoots` 该不该跟着 `writable` 走：不该跟，该直接清掉。**

- 它的来源是 `run-driver.ts:498` 的 `[themesRoot(host.process.home)]`——**为主 agent 改桌面主题目录开的口子**，与团队无关。
- `guardRuntimeWritePath`（`tools/guard.ts:291-327`）签名里**没有 policy**，全程不看模式；`memberAgentConfig` 与 `childAgentConfig` 都没清它，`...base` 原样带下去（实测：只读成员的 `runtimeWritableRoots` = `["<home>/desktop/themes"]`，与父配置一字不差）。
- 一个团队成员没有任何理由去写桌面主题目录。正确形状是：**`runtimeWritableRoots` 只属于"用户直接在对话的那个 agent"，派生出去的运行（成员与子代理）一律不继承**——这比"跟着 `writable` 走"更简单，也更容易在用例里钉死（断言派生配置里这个字段是空的）。子代理那边是同一个洞，一并补。

### I. 放弃的两个方案

**方案一：只等，不摘信号**（把 `settleMembers` 加进 `agent.start()` 的 `finally`，成员信号仍挂 `run`）。

- 优点：最小、有先例（`settleSubagents`）、协议与收场条件都不动。
- **放弃理由**：它把"成员活着"押在"`dispose` 排在等待之后"这个**顺序**上，而不是押在作用域上。任何一条别的路径提前掐了 `run.signal`（会话归档 `session-table.ts:154`、宿主收场、`parent-watchdog`）成员照样一起死，而那三条与"用户按停"在信号上**完全同形**——这正是上一轮花力气加 `interruptedBy` 要区分的东西。骨架那条规矩要求生命周期挂在作用域上，不是挂在两行代码的先后。
- 它还解决不了用户的另一半诉求：模型的循环已经结束，团长拿不到结论，"team 实际运行不起来"只好了一半。
- **它是推荐方案的第一刀**，不是替代品。

**方案三：成员完全后台化**（摘信号，运行照旧在模型停口时收场，界面另开一条"团队还在跑"的指示）。

- 优点：运行短、没有"永远不结束"的风险、与 design §11「工作项树是后台作业的同一个机制」最贴。
- **放弃理由**：
  1. 直接违背用户明写的诉求（「所有成员没有结束时，主对话不应该结束」）；
  2. **帧流没有会话级出口**。运行一收场 `journal` 就被丢掉（`run-driver.ts:661`），成员随后的三帧会带着旧 `runId` 挤进下一轮——那正是 §A2 实测出来的泄漏。要做方案三就得先造一条会话级帧通道，**比推荐方案还大**；
  3. 团长永远不会主动回来看结论，团队仍然要靠用户手动催。

## What Changes

**第一刀 · 成员不再被杀（单独可验收）**

- 新增 `team/member-registry.ts`：会话级的在飞成员名册，形状抄 `subagent/registry.ts` 的 `waitFor` / `cancelAll`，但**只管在飞与中止，不管账**（工作项树已经是账，第二本账必然漂移）。
- `composition/member.ts`：`beginRun` **不再接 `parent.signal`**；controller 由名册给。
- `composition/agent.ts`：`finally` 里 `await settleMembers(...)`，与 `settleSubagents` 并列。
- `host/work-executors.ts` + `work-runtime.ts`：名册按**会话**装配，不按运行。
- `host.ts` 的 `interruptSession` 连带 `members.cancelAll(USER_STOP_REASON)`；会话归档 / 移除同理。
- **把那条没有区分力的断言换掉**：`work-executors-wire.test.ts:152` 从 `TERMINAL.has(status)` 改成 `toBe('done')`。

**第二刀 · 运行由成员唤醒续跑**

- `agent.start({ claim })` 接一个「等成员」的认领源；没有在飞成员时行为逐字不变。
- 唤醒事件是**通知**（工作项标识 + 终态），不是结论；结论仍只在黑板上。
- `prompts/35-team.md:36` 改写（§G 三条）。

**第三刀 · 跨轮次隔离**

- `composition/work-publish.ts`：基线帧标注"这是对齐用的快照，不是这一轮发生的事"（结构化字段，不靠文案）。
- `topos-app`：基线帧**只对齐影子状态、不建行**；迟到帧按帧自带的 `runId` 归位到它自己的那一块，而不是 append 到末尾；`transcript-model.ts:200` 的 `fresh` 判定不再因为一帧迟到帧就清空整个 `seen`。
- host：运行结束之后仍要发的帧走**会话级 journal**（伪 `runId` 有先例：`history-replay.ts:54` 的 `replayRunIdOf(sessionId)`），不再借一个已经丢掉的运行 journal。

**第四刀 · `writable` 不再是假话**

- `memberAgentConfig` 交 `inheritedTools` + 按 `TeamMember.expert` 设 `expert.toolNames`。
- `Write` / `Edit` 加 `policy.mode` 闸（唯一判定处，`read-only` 一律拒；`scope: 'runtime'` 那条路同样受它管）。
- `runtimeWritableRoots` 在成员与子代理的派生配置里一律清空。
- `team-prompt.ts` 给只读成员**显式**标出只读（今天只标可写的，"没标"与"没配"不可分辨）。

**第五刀 · 重启后有交代**

- 派发时把 `lifecycleId` 落到工作项上（挂点与"真的进入进行中"同一次判定）。
- 孤儿判定用 `DISPATCHABLE_ASSIGNEE_KINDS` 而不是只认 `job`。
- 把 `cancelJobsOnCascade` 与 `jobs.cancelAll()` 接上（今天零生产调用者，于是级联取消只改状态、不掐进程）。

## Capabilities

### Modified Capabilities

- `topos-team`：成员生命周期挂会话作用域；成员按专家白名单裁工具面；`writable` 落到工具面与模式闸。
- `topos-agent-loop`：运行的收场条件拆成「模型这一轮说完了」与「运行结束了」；`run.settled` / `run.finished` 时机变严（形状不变）。
- `topos-work-tree`：派发时落 `lifecycleId`；孤儿回收覆盖所有有执行体的 assignee；级联取消真的掐进程。
- `topos-sandbox`：`read-only` 从"只约束 `Bash`"变成"约束文件写工具"。
- `topos-desktop-client`：转录按轮次隔离（迟到帧归位、基线帧不建行）；任务列表与 TeamBoard 并排。

**协议无变更**（不加事件、不抬次版本）。

## Impact

| 文件                                                                             | 量级                                                  |
| -------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `packages/topos-core/src/team/member-registry.ts`（新）                          | ~120 行                                               |
| `packages/topos-core/src/composition/member.ts`                                  | 改 ~40 行（信号来源、工具面、`runtimeWritableRoots`） |
| `packages/topos-core/src/composition/agent.ts`                                   | 改 ~30 行（`settleMembers`、`claim` 源接线）          |
| `packages/topos-core/src/composition/subagent.ts`                                | 改 ~5 行（清 `runtimeWritableRoots`）                 |
| `packages/topos-core/src/composition/work-publish.ts` / `work-dispatch.ts`       | 改 ~25 行（基线标注、`lifecycleId`）                  |
| `packages/topos-core/src/tools/fs-write.ts` / `fs-edit.ts` / `guard.ts`          | 改 ~30 行（模式闸，唯一判定处）                       |
| `packages/topos-core/src/work/reclaim.ts` / `job.ts`                             | 改 ~20 行（孤儿判定放宽）                             |
| `packages/topos-core/prompts/35-team.md`                                         | 改 ~10 行                                             |
| `packages/topos-host/src/{run-driver,work-executors,work-runtime,host}.ts`       | 改 ~60 行                                             |
| `packages/topos-app/src/{transcript-model,transcript-work,transcript-member}.ts` | 改 ~60 行                                             |
| `packages/topos-app/src/AppTranscript.tsx` + `app-transcript.module.css`         | 改 ~40 行（并排）                                     |

依赖：`topos-team-runtime` 两刀已落地；本 change 叠在它上面。

**`app` 那一条的落点判断**（只给设计，本轮不改代码）：并排的唯一自然落点是 `AppTranscript.tsx:273-304` 的 `assistantSurface` 循环——那是**唯一**同时拿得到"一段 task 行"与"一段 member 行"的地方，而 `groupMembers(mergeNotices(groupTasks(shown)))` 的输出里两者天然相邻（帧序注定 task 组在前：`work_create` 的 `work.delta` 先落，派发器随后才发 `member.started`）。CSS 落点是 `app-transcript.module.css` 里新加一个两栏容器，880px 正文宽下两栏各约 430px，与 `team-board.module.css` 的 `.roster`（`minmax(240px, 1fr)`）天然兼容、窄栏自动退单列。

**用户说的「还是优先展示了任务列表」不是渲染条件问题，是顺序问题**：`AppTranscript.tsx:251-258` 的注释明写「一趟走完，顺序就是行到达的顺序」，而 TeamBoard 只在有 `member` 行时才出现（`:300` 的 `rows[0]?.kind === 'member'`）。若成员一帧都没发出来（团队没派出去、或派发被杀），屏幕上就只有任务列表——**这与本 change 第一刀是同一件事**：成员被杀的会话里 `member.started` 会发，但整块看板随即变成一排"被取消"。

## Non-goals

- **不做成员之间的直接通信**，不给成员开收件箱。D5 一个字不动。
- **不新增 `SessionPhase`**（理由见 §E）。
- **不把子代理与成员合并**。
- **不重排上下文层级**：成员的 `SessionContext` 已经挂在工作区下（`member.ts:203`），这一层是对的，只有信号错了。
- **不给成员单独的帧通道**（"看成员内部"仍然是"按成员自己的会话另开一条流"，`protocol/member.ts` 已有裁决）。

## 已知口子

- **「运行永远不结束」是这份设计新引进的失败形态**，两条已知路径：
  1. **一个成员挂死**（端点不回、工具卡住）。成员有自己的轮数预算，但**没有墙钟上限**——作业有（`work/job.ts` 的 `DEFAULT_TIMEOUT_MS`），成员没有。要补一条同量级的默认上限，可配。
  2. **一个成员等审批而没人应答**。成员的 `ask` / `permission` 通道是从团长那份配置 `...base` 继承的，请求会停在 `RequestHub` 上；而 `run-driver.ts:660` 的 `host.requests.dropSession` 今天在运行收场时把停着的请求全丢掉——改后运行不收场，请求还在（这是好事），但**多个成员并发时，弹出来的审批分不清是谁的**：请求载荷里没有成员标识。这条要么在本 change 里给请求带上来源，要么如实记成口子。**建议前者**，否则"三个成员同时要审批"在界面上是三张一模一样的卡。
- **`work.delta` 仍然没有 `runId` 判据**。本 change 只让迟到帧归位，没有让发布器认自己那次运行——`composition/agent.ts:367` 那条纪律的第四个落点仍然缺。真正的形状是"状态帧应当是会话级的、与运行无关"，那是另一件事。
- **「读写工具的模式闸」会改变所有只读会话的行为**，而全仓今天没有一条用例断言 `read-only` 挡得住 `Write`——也就是说这条改动**没有回归网**，得先补用例再动实现。
- **`writable` 与专家的 `mode` 会打架**：`assets/experts/writer.json:4` 是 `workspace-write`，而团章里可以把它配成 `writable: false` 的成员。两处谁说了算要显式裁决（建议取交集，理由是"收窄不能靠继承"）——本 change 未定，写在这里。
- **变异检验的一条已知杀不死**：`settleMembers` 与 `settleSubagents` 是两份形状相同的等待逻辑。把其中一份删掉，另一份的用例不会红。正确反应是让它们共用同一个原语，而不是各写一遍——但子代理那份还带着收件箱排空，合并要先把那部分拆出去。**没做，明知。**

## 实施更正（第 1 / 2 刀 + `writable` 白名单落地之后）

**1. 「协议不抬版本」不成立，已抬到次版本 15。**

上面那句话的前提是「只用既有事件」。真做下来，唤醒**必须**是一个新的会话事件：

- 落地手段是既有的 `claim` 接缝，而 `claim` 交出来的东西**按定义就是模型可见输入**——
  `loop/turn.ts` 的 `prepare` 无条件把它追加进会话日志，随后投影进模型请求；
- 交空表等于让循环当场退出（`runTurns` 的判据就是"认领为空"），那是被否掉的
  「成员完全后台化」方案。也就是说这条唤醒**没有办法只当进程内信号**；
- 既然它必然进模型请求，「模型可见即已记录」就要求它有自己的会话事件
  （design §7 的推论，`subagent.report` 立过同一条先例）。

于是新增会话事件 `member.wakeup`，`PROTOCOL_MINOR_VERSION` 14 → 15，理由与降级路径
逐条写在 `protocol/version.ts` 的变更史里。前例是次版本 14——它同样是"新增一个会话
事件（`run.settled`）"。四件事一次做齐：版本号 + 变更史、投影规则（`derive.ts`，
表的键是穷举的，漏了编译不过）、逃生舱用例（`observability/replay.test.ts`：它落进
`entryOf` 的 `default`，变成一条带类型名的 `other`）、`topos-cli` 的脱敏表
（`report/redact.ts` 是 `Record<SessionEventType, …>`，少一个键编译失败）。

**包裹文本写在事件里**，投影只搬运——用例断的是"日志里那条的正文，与真的送进模型
请求的那一段逐字相同"，而不是"日志里有这么一条"。

**2. 三条已知的存活变异（如实记）。**

- `memberAgentConfig` 里的 `tools:` 过滤**杀不死**：`expert.toolNames` 会在
  `agent.ts` 的出口再裁一遍，两者对最终工具表等效。留着它是为了与
  `childAgentConfig` 同形、并在 `expertScoped` 回退时兜底；有区分力的那一层是
  `expert.toolNames`（删掉它，两条用例红）。
- 「成员的信号摘掉父运行」这一条**在宿主端到端用例上杀不死**：收场条件改严之后
  `run.dispose()` 必然排在成员收场之后，旧 bug 被新等待遮住了。有区分力的那一层在
  core（`member-lifecycle.test.ts` 直接 `run.dispose()`，红 3 条）。这正是 §I 放弃
  方案一的理由的反面证据：两者互相遮蔽，所以**两半都要有**，且判据必须落在作用域那一层。
- `settleMembers` 与认领源在宿主端到端用例上**互相遮蔽**（各删一个仍绿，一起删才红）。
  各自有区分力的层在 core：删 `settleMembers` 红「模型调用炸了这条路」，
  删认领源红「成员落终态把团长叫醒」。

**3. 未做（明知）：** 第三刀（跨轮次隔离）与 `Write`/`Edit` 的模式闸另有人做；
第五刀（派发时落 `lifecycleId`、孤儿判定放宽、级联取消掐进程）本轮**一行未动**——
宿主重启后成员那一侧留下的 `in_progress` 项仍然没人回收。
