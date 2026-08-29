# 设计：会话任务队列

## D1. 队列的真相源在宿主，界面只做视图

界面本地再攒一个队列、忙态下不提交——**错**。宿主那条队列因跨会话预算满
（`maxConcurrentRuns`，缺省 4）而必须存在、关不掉；两个队列并存会让屏幕上的顺序与实际
执行顺序对不上，而没有任何一处说得出为什么。

所以：队列的增删改序全部经 RPC 落到宿主，宿主广播全量快照，界面渲染它。界面不维护
第二份顺序。

## D2. 队列项获得身份与时刻

`QueuedInput` 加 `id`（宿主生成）与 `at`（入队那一刻的宿主时钟）。

`at` 由宿主给而不是界面：多客户端看同一条会话必须是同一个时刻，而"这一句是什么时候交
上来的"本来就是宿主自己的事实。

**实现之后的修正**：这一格眼下**只用来做协议兼容的闸**（白名单少一笔就整条丢弃），
队列行上并没有把它画出来。上面说的「用来画那一项的时刻」是本轮没兑现的部分——要画
它得连带决定用哪一套时刻措辞（`moment-text.ts` 的 `timeTextOf` 正好只剩一个消费者）。

**唯一的构造点是 `ToposHost.submit`**（automation 与控制面都走它），所以加字段不会漏。
PR #42 已经把收尾那条"拆成位置参数再喂回 `submit`"的路改成整份 `QueuedInput` 认领，
新字段不会在那里被静默丢掉——这条正是当时改它的收益之一。

## D3. `queue` 信封按会话作用域投递

```ts
{ type: 'queue', sessionId, items: readonly { id, text, at }[] }
```

**照 `emitFrame` 的作用域投递**（`this.attached.get(listener)?.has(sessionId)`），
不走 `broadcast`。理由直白：队列项装的是**用户原文**，而 `broadcast` 发给所有连着的
客户端、不看它们订阅了哪条会话。`attach` 时补发一条当前队列。

语义照 `status.pending` 的先例：**空表与缺席是两件事**——空表是「我确认一项都没有」，
缺席是「这个后台服务说不出来」。

这是宿主控制面信封，**不动 core 的 `PROTOCOL_VERSION`**。老客户端认不出新类型会被
`parseClientEnvelope` 的白名单直接丢弃，安全降级。

注意 `AgentEnvelope` 在 `@topos/host` 与 `@topos/app` 各有一份**手抄副本**
（`topos-app` 禁止 import `topos-host`，见其 eslint 的 `NO_HOST`），新增一档要两边各写
一遍，且 `parseClientEnvelope` 是逐字段白名单重建——漏一笔的形态是两头各有用例、中间
整个丢掉，全仓一条用例都不会红。

## D4. 用户气泡的唯一来源改成宿主那一帧

**这是本设计最要紧、也最需要被质疑的一条。**

### 今天是什么样

协议里没有"用户消息"这种 agent 事件。用户气泡有两个来源：

1. 客户端提交时本地乐观加的一行（`live-state.ts` 的 `local-user`），只活在那个客户端进程里；
2. 重连或重启后由日志投影补回来的那一条（`transcript-model.ts` 的 `appendUserTurn`，
   认 `REPLAY_NOTICE_CODES.user`）。

宿主侧的 `recordUserTurn`（`session-frames.ts`）在**「这一轮真的要跑了」**那一刻把用户
那一轮记进内存帧表，形状与日志投影出来的**完全相同**，但**刻意不广播**。那份文件头把
理由写得很清楚：

> 此刻在线的客户端正是"已经自己画过一行"的那些，补一帧过去就是两条一模一样的气泡并排。

### 为什么现在可以改

排队项**不再走本地乐观画行**（那是本提案的产品裁决），于是对它而言，「已经自己画过一行」
这个前提消失了。`recordUserTurn` 的位置恰好就是我们需要的那一刻——它卡在排队早返回
**之后**、driver **之前**，注释原文：「上面那条早返回把文本压进了队列，那一句要等下一次
放行才真的开跑」。

所以不需要发明任何新字段来告诉界面「这一项开跑了」：**让那一帧发出去**即可，客户端用它
已经认得的形状渲染，转录那一侧一个字都不用改。

### 采用的方案：本地乐观项从 transcript 挪到队列条

- 客户端提交时**不再** dispatch `local-user`，改为记一个**本地待发项**（进队列条，不进
  transcript），同时照旧写 `lastUserText`。
- 宿主 `recordUserTurn` 时广播那一帧；客户端收到即画成定稿用户气泡，并移除对应的本地项。
- 排队的那些：宿主的 `queue` 广播替换本地待发项；轮到它执行时 `recordUserTurn` 的帧到达，
  它从队列条转进对话流。

收益：

- 用户气泡收敛到**一个**来源，`local-user` 与帧投影"两套形状、无去重"的既有隐患一并消掉
  （帧走 `seenKeyOf` 的 runId+seq 去重，本地行没有任何去重）。
- **不依赖 `session.submit` 的回执**。那个回执要等整条 run 装配完（含拉起 MCP 子进程），
  按它分流会让用户按下发送后面对一段空屏。而 `recordUserTurn` 在装配**之前**，只隔着
  `requireModel` / `adoptIfOnDisk` 两个 await。

必须同时守住的：

- **`lastUserText` 仍在任何 await 之前写**。会话被占用后的「强制接管并重发」读的就是它
  （`app-flows.ts` 的 `takeoverAndResend`），`session-locked-takeover.test.tsx` 把
  `['在吗','在吗']` 钉成了规格。挪到 await 之后，重发会发一句空串。
- **失败路径**（`requireModel` 抛、会话锁被占）不会有帧，本地待发项必须回落成可见的错误
  且文本找得回来，不能凭空消失。

### 已知代价

- **用户气泡下面那个时刻没了**（实现时才发现，用户已确认接受）。它从前由提交那一瞬的
  本机时钟随本地乐观行带入；那一行撤掉之后，宿主**没有合法通道**把它送过来——
  `NoticeEvent` 只有 `type` / `level` / `message` / `code` 四个字段，协议 v1 已冻结；
  而帧头的 `ts` **不能顶替**：历史会话是宿主现投影出来的，那批帧的 `ts` 是"此刻"，
  照抄会给昨天的对话集体盖上今天的时刻（`GuiRow.at` 的注释早就写着这条，我第一次就
  踩了）。于是「没记下就不摆」那一档从边角情形变成常态。要拿回来得给协议加一个可选
  字段（次版本 +1），单独一次改动。
- **老客户端 + 新宿主**会看到两条气泡（它仍然本地乐观画行，又收到了广播帧）。桌面端
  sidecar 随包发布，实际风险低；但 `http-face.ts` / `daemon-endpoint.ts` 那条路上说不好。
  若要稳妥，可在 `attach` 参数里带一位「我自己不画用户行」，宿主据此决定发不发——**本
  提案倾向不做**，多一个协商位换一个几乎不存在的场景，代价更大。
- `recordUserTurn` 那条"不广播"的裁决被改写。改的是它的**前提**（客户端不再自己画），
  不是它的判断力。`session-frames.ts` 的文件头必须同步更新，否则下一个人读到的是一份
  与代码相反的论证。

### 备选（若 D4 被否决）

**排队项照旧进对话流**，只是额外在队列条里出现一份索引。零风险、零协议改动，代价是
"我说过的话"与"还没执行的话"在屏幕上长得一样，且拖拽改序时对话流里的顺序跟不跟着变
又是一个新问题。**不推荐，但它是可退的那条路。**

## D5. 发送入口：有内容就是发送，空的才是停止

裁决（已确认）：输入框有内容时圆钮是发送（忙态下即入队），`Enter` 同理；输入框为空时
圆钮是停止。这与参考实现一致（那张图里输入框空着，圆钮是方块）。

**实现之后的修正：这是收窄，不是推翻。** 上面写「必须显式推翻两处立案」是过度表述。
那两条裁决的实际落点是**空输入框**那一档——`composer-busy.test.tsx` 的三条守的都是待答
那一摆（那里没有编辑器，`hasDraft` 恒为假），`app.live.test.tsx` 那条也是空框点圆钮。
新规格只在**手上有草稿**时改变行为，于是既有用例**一条都不用改**，实测全绿。

当年那两条顾虑（圆钮变回箭头像"做完了"、按下去**静默**入队）在有草稿时本来就不成立：
屏幕上有字，而入队这件事现在有排队条说得出口。所以要改的只是 `run-phase.ts` 那段论证
的适用范围，把"空输入框"这个前提写进去。

**`runInFlight` 不动**：它答的是"这一轮结束没有"，圆钮的形态从此不再单看它，而是
`hasDraft ? 发送 : (runInFlight ? 停止 : 发送禁用)`。

遗留问题：有草稿时没有停止入口。给 `Esc`（或圆钮长按）留一条，写进 tasks。

## D6. 「立即执行」= 提到队首 + 只掐运行不清队列

`interruptSession` 今天做三件事：`cancelQueuedInput`（清空整条队列）、`sessions.interrupt`、
掐成员；并**刻意不掐长驻进程**。promote 不能复用它——会顺手删掉其余排队项。

拆出 `abortCurrentRun(sessionId, reason)` = 掐运行 + 掐成员（长驻进程仍不掐）：

- `interruptSession` = `cancelQueuedInput` + `abortCurrentRun(USER_STOP_REASON)`
- `promote` = 移到队首 + `abortCurrentRun(<自己的原因>)`

**`abortCurrentRun` 绝不能碰 `dispatching`**。`clearQueue` 里那句 `delete record.dispatching`
是队列那一半的事；把它挪进 `abortCurrentRun` 会重新打开「新提交直接跑 → 同会话两轮并发」
的口子。

中断原因单独一条（不用 `USER_STOP_REASON`，那一种界面是静默的）。文案是**名词性**的，
因为它会被填进 `notice-fields.ts` 的模板 `运行已中止，中止来源：${by}`：

> `您在排队列表中选择的优先执行操作`

**promote 拿不到可掐的运行时不许静默返回 ok**：当前轮可能还在装配、`abort` 尚未绑定
（`bindAbort` 前隔着三次 await），此时 `interrupt` 打在上一轮留下的、已 dispose 的
controller 上是空操作。回执要如实说「当前这一轮尚未开始，已将它排到队首」。

## D7. `update` 命中带 `preapproval` 的项一律拒绝

`QueuedInput` 带 `preapproval`，而定时任务那条路（`automation/dispatch.ts`）走的就是
`host.submit(..., preapprovalOf(task))`；预算满时它会原样落进同一个队列。

允许改文本而保留这一格，等于让人把任意文本塞进一次**已获预先批准的无人值守运行**。
`update` 因此在命中带 `preapproval` 的项时返回明确拒绝（不是静默无操作）。

## D8. `needs-input` 那一档

待答时 composer 已切成答题面并卸掉编辑器（`topos-desktop-runtime-ux` 的裁决），此时：

- **队列条照常显示**（它是"还没执行的话"，与"正在等你回话"不冲突）；
- **不提供入队入口**（没有编辑器）；
- **promote 可用**，语义是"这一轮别问了，先干这个"：`abortCurrentRun` 会连带把
  `RequestHub` 里挂着的槽按取消兑现（收尾的 `dropSession` 已有这条路），待答卡随之消失。
  这一条要有用例。

## D9. 队列在界面的落点：`LiveState` 上单独一张表

**不挂进 `UiSession`**。`reduceLive` 的 `hydrate` 会用 `asSessions` 的白名单重建整条
`sessions` 数组（今天只有 `preview` 靠 `keepSessionTitles` 救回来），而 `archiveSession`
那条路 hydrate 之后**不 attach**，队列条会消失且没有补回的路。

改成 `LiveState.queues: Record<sessionId, QueuedItem[]>`，与那条会被整份替换的数组无关。
顺带也躲开 `live-state.ts` 只剩 25 行有效余量的问题（新状态与 reducer 分支放新文件）。

## D10. 落点与行数

上限 500（跳空行跳注释）。实测余量：

| 文件                             | 有效行 | 用途                                     |
| -------------------------------- | ------ | ---------------------------------------- |
| `topos-host/src/run-queue.ts`    | 94     | **队列增删改序的实现放这里**，余量充足   |
| `topos-host/src/control.ts`      | 407    | 四条 RPC 的注册与参数解析（93 余量，够） |
| `topos-host/src/host.ts`         | 479    | **只加转发**，逻辑一律不进（21 余量）    |
| `topos-app/src/ComposerDock.tsx` | 85     | **队列条挂这里**（415 余量）             |
| `topos-app/src/AppComposer.tsx`  | 贴顶   | **不加东西**；发送入口那处是改，不是加   |
| `topos-app/src/live-state.ts`    | 475    | 新状态与分支进新文件，见 D9              |

新文件：`topos-app/src/ComposerQueue.tsx` + `composer-queue.module.css` +
`topos-app/src/session-queue.ts`（状态与 reducer 分支）。

## D11. 拖拽

原生 HTML5 `draggable`，不引 dnd 库（app 包目前零 dnd 依赖）。两件事必须先解决：

1. **Tauri 的 `dragDropEnabled` 默认为真**，webview 的 OS 拖放接管会吞掉 HTML5 的
   dragstart/dragover/drop。仓里唯一依赖 HTML5 drop 的地方是 `ComposerEditor` 的
   `handleDrop`（拖文件进输入框），而**没有任何用例覆盖它在真壳里生不生效**——
   也就是说这条路今天通不通，仓里没有证据。**落笔前先在真机壳里验一次。**
2. 队列条紧挨在输入框上方，而输入框本身就是一个文件拖放目标，`dataTransfer` 语义会打架。
   拖拽把手要限定在行首的握把上，且 `dragstart` 里设置自有的 `dataTransfer` 类型。

**无障碍**：只给拖拽不给键盘等价物，与本仓在 `aria-busy` / `aria-keyshortcuts` 上的既有
立场不一致。因此**上移/下移按钮与拖拽同时提供**，且上移/下移先做——它不依赖 D11.1 的
真机验证结论。

## 风险与已知口子（写下来，不假装修好）

- **「派发中」那几毫秒撤不回来**：一项若已交给 `submit`、还没落到 driver，此时 promote /
  remove / update 拦不住它。`clearQueue` 的注释已经如实记过这个窗口。区别是本提案要求
  RPC **回执说实话**（`{ ok: false, reason: 'already-dispatched' }`），不静默 ok。
- **队列在宿主内存里**，sidecar 重启即失。与今天一致，只是从此看得见。
- **两个客户端同时拖拽**互相覆盖（后到者赢）。不做冲突解决。
- **一次收尾可能引出两轮泵**（PR #42 起 `drainAfterRun` 也挂在正常收场上），上限由
  `requeueIfFull` 兜住，已有并发哨兵用例钉住。本提案不改这条。
