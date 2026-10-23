# 诊断：为什么直接 @ 外部 Agent 好用，而 team 派给同一个 Agent 反复失败

> 面向零上下文读者。结论全部建立在 `~/.topos` 下的真实字节上，**不是读代码得出的推断**；
> 每一条都给了取证路径与时间戳，可自行复核。

## 一、现象

同一个 Agent 档案（`local-claude-code`，命令 `/Users/zhaoxu/.nvm/.../bin/claude`），两条路：

- **直接 @**：转录里有完整执行卡、正文、已完成状态。
- **team 里派给它**：反复以两种形态失败——

  ```
  成员执行时出错：Claude Code 的这一轮被中断，结论没能交回。。这一条工作项没有产出，…
  成员执行时出错：Claude Code 没有交回结论。请确认它在本机可以正常启动并已完成登录，…
  ```

## 二、两条路逐格差异表

汇合点是 `ExternalManager.dispatch`。上游两条路的每一格：

| 格                 | 直接 @                                                                   | team 成员                                                                                | 差在哪                                                 |
| ------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 入口               | 宿主直接用户提交 → `createConversationSubmitter`                         | `member.ts` 成员委派 → `member-external-delegate.ts` → `memberTaskRunnerOf`              | 只是入口不同，本身无害                                 |
| `delivery`         | `'conversation'`                                                         | `'conversation'`                                                                         | **相同**                                               |
| `sessionId`        | `` `${ownerSessionId}--external-${uuid}` ``（`createConversationChild`） | `` `member-${uuid}` ``（`external-agent-runtime.ts:99`）                                 | 形状不同，但 `emitTask` 的守卫对两者都不放行，**无害** |
| `ownerSessionId`   | 用户那条会话                                                             | **团长那条会话**                                                                         | 见下文，这一格是祸根                                   |
| `access`           | 不传 ⇒ 最宽档                                                            | `accessOf(profile, member, cwd)`：`full` / `workspace-write` / `read-only` + `extraDirs` | team 更严，**符合 D3**                                 |
| `directory`        | `project = 工作区根`                                                     | `project = profile.workdir ?? 工作区根`（实测 `/Users/zhaoxu/Documents/code`）           | 档案说了算，**符合设计**                               |
| 授权回调           | 宿主的 `directMessageAuthorizer`（用户点同意）                           | `async () => true` + 事先在档案里定死的 `access`                                         | 见 §五「授权边界」                                     |
| 指纹               | `authorizationFingerprint(task)`，写进任务日志                           | **同一份**，实测 `kind:"authorization" allowed:true` 有留痕                              | **相同**                                               |
| 谁持 `AbortSignal` | 无（任务活过本轮）                                                       | 成员名册票据 `ticket.signal`                                                             | team 多一格                                            |
| 墙钟上限           | 无                                                                       | 无（`timerFor` 在 `timeoutMs === undefined` 时不装定时器）                               | **本轮已确认不是超时**                                 |
| 结果怎么取回       | 收件箱 → `deliverExternalInbox` → 团长会话日志                           | `manager.wait` 后再读 `manager.inbox(ownerSessionId, …)`                                 | **两者抢同一个收件箱**                                 |
| 谁能取消它         | 只有用户                                                                 | 用户、成员名册、**以及团长手里的 `external_agent_cancel` 工具**                          | team 多出一个杀手                                      |

**多出来的只有三格：票据信号、收件箱二次读取、团长的外部 Agent 工具面。**
后两格各自单独构成一个失败模式。

## 三、根因 A：结论被团长的对话收件箱吃掉（对应「没有交回结论」）

### 代码路径

`task-execution.ts` 的 `finish()` 按顺序做三件事：

1. `options.docs.write(".../inbox/<ownerSessionId>/<instructionId>.json", …)` —— 写收件箱；
2. `await options.resultReady?.(task)` —— `service.ts` 的 `deliverConversationResult`，
   对 `delivery === 'conversation'` 的任务调 `deliverExternalInbox(manager, owner.log, …)`，
   它**读空整个收件箱、写进团长会话日志、然后 `docs.delete(entry.key)`**；
3. 之后才落终态 → `manager.wait` 返回。

`memberTaskRunnerOf` 在 `wait` 返回**之后**才 `manager.inbox(ownerSessionId, workspaceId)` ——
那时那份 doc 已被第 2 步删掉。**这不是竞态，是确定顺序**：每一条完成的成员任务都必然读到空。

### 实测字节

任务档：`~/.topos/topos.external-agent/users/k-local/tasks/*.json`
团长会话：`~/.topos/users/local/workspaces/custw/sessions/cc628aa1-…/events-00000.jsonl`
黑板：`~/.topos/users/local/workspaces/custw/work/blackboard/events-00000.jsonl`

| 任务       | 状态      | 团长会话收到 `topos.external-agent.result` | `bodyText` 长度 | 黑板写下的话                                |
| ---------- | --------- | ------------------------------------------ | --------------- | ------------------------------------------- |
| `5e47ea74` | completed | `1789032278623`                            | **2469**        | `1789032278656`（33 ms 后）「没有交回结论」 |
| `f5546000` | completed | `1789032815727`                            | **2839**        | `1789032815767`（40 ms 后）「没有交回结论」 |

**结论真的产出了、长度上千字、已经进了团长的会话日志**，而 30–40 毫秒后团队黑板上写的是
「Claude Code 没有交回结论。请确认它在本机可以正常启动并已完成登录」。
那句话把一次成功说成了登录失败。

### 附带的第二个错误

这条通道本身还违反 D1（`member.ts` 文件头：**结论只走黑板，不走收件箱**）。
`EXTERNAL_RESULT_EVENT` 是**模型可见**投影（`delivery.ts` 的 `projectExternalResult`
把它投成一条 user 消息），于是成员的完整结论被直接塞进团长的上下文——
那正是「父子直连收件箱」这条被禁的形态，只是换了个名字。

## 四、根因 B：团长用 `external_agent_cancel` 掐掉了自己派出去的成员（对应「被中断」）

### 实测字节（两次，形态一模一样）

团长会话 `cc628aa1-…` 的 `assistant.message` 原文（未经改写）：

> **`1789032831315` 之前一步**
> reasoning: _"There's another external task 45d3e0b9 spawned — a duplicate re-dispatch of the
> same clean-nslide-worktree task, now running. … Let me cancel it to avoid confusion."_
> text: 「又一个重复派发被自动生成了（`45d3e0b9`）——工作树已经干净，它跑起来只会是空操作。停掉它。」
> toolCalls: `[{ name: "external_agent_cancel", input: { task_id: "45d3e0b9-…" } }]`

时间线（毫秒）：

| 时刻          | 事件                                                   |
| ------------- | ------------------------------------------------------ |
| 1789032826584 | 成员任务 `45d3e0b9` 创建，`authorization allowed:true` |
| 1789032826645 | `running`，claude 进程起来，开始流式输出               |
| 1789032831315 | **团长调用 `external_agent_cancel`**                   |
| 1789032831342 | 任务 `state → cancelled`                               |
| 1789032831437 | 黑板：「Claude Code 的这一轮被中断，结论没能交回」     |

另一次完全同形：任务 `814a7393` 起于 `1789032311181`，团长先 `external_agent_inspect`
（`1789032322608`）看了一眼，随后 `external_agent_cancel`（`1789032329484`），
任务 `1789032329551` 转 `cancelled`。**两次都在任务开跑后 5 秒与 18 秒内被掐。**

### 为什么会这样

成员任务以 `ownerSessionId = 团长会话` + `delivery: 'conversation'` 派出，于是它
**在团长自己的对话面上长得和一条「@ 出来的外部 Agent 任务」一模一样**，而团长手里同时装着
`external_agent_list / inspect / send / cancel`——`tools.ts` 的鉴权只检查
`repository.get(id, ownerSessionId, workspaceId)`，即「同一个会话就能操作」。

任务上没有任何一个字段说得出「这是某位成员的执行体，不是你派的外部任务」。
团长把它当成一次误触发的重复派发，礼貌地清理掉了。

**这就是「被中断」三个字的来源：不是超时、不是名册、不是父运行回收——是团长自己。**
（本会话早前撤掉的 30 分钟墙钟上限确认与此无关：`timerFor` 在无上限时返回 `undefined`，
两次取消都发生在任务启动后 20 秒内。）

## 五、修法：收敛而不是并列

用户的硬约束是「调度方式要和 external-agent 实现一致，不要写两套逻辑」。
因此不新造通道，只把 team 那条路上**多出来的两格**去掉：

1. **收件箱那一格去掉。** 成员任务不再写派活方的对话收件箱，结论改从
   `manager.wait` 返回的那个 `ExternalTask` 身上的 `result` blob 取
   （`journal.text(settled.result)`）——那是 `finish()` 写收件箱时用的**同一份字节**，
   不是另开一条流。收件箱本来就是「@ 出来的那条路把结论送进用户对话」的专用通道，
   成员的结论按 D1 只走黑板，它压根不该经过那里。
2. **团长的外部 Agent 工具面够不着成员任务。** 任务上新增 `origin: 'member'` 标记，
   `tools.ts` 里凡是按 `task_id` 定位的动作（inspect / send / wait / cancel）
   一律拒绝这类任务，并告诉团长该去工作项那一面。
   这落的正是 D5「**进程的主人只有一个**」——成员任务的主人是成员名册票据，
   团长手上不该有第二个把手。

**授权边界怎么守住的：一个字没放宽。**
`accessOf` 仍然按 Agent 档案与成员的 `writable` 算出 `read-only / workspace-write / full`，
`access` 仍然随任务存下并对追加指令同档生效，授权指纹仍然写进任务日志。
本次改动**不碰 `authorize` 回调、不碰 `permission`、不碰 `access` 的计算**；
新增的 `origin` 只做一件事：**收窄**团长能对这条任务做什么。方向是更紧，不是更松。

## 六、顺带修掉的文案缺陷

同一段话里有三处问题，全部可从上面黑板的原文里逐字看到：

- **双句号**：`member-external-delegate.ts` 的 `failureOf` 结尾已有「。」，
  `member.ts` 的 `caughtOutcomeOf` 又拼一个「。」→「重新指派。。这一条」。
- **同一件事说三遍**：「重新指派」在一段话里出现三次。
- **唯一产出被括号降级**：`postToBoard` 无条件把原因套进「（未正常收尾：…）」，
  而失败时 `summary` 是空串——**这段话是这一轮唯一的产出**，却被标成了次要信息。

按 `control/rules/user-facing-copy.md` 的三段式重写：发生了什么 · 为什么 · 下一步，各说一遍。
