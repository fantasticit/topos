# 任务：会话任务队列

前置：基于 `fix/session-queue-drain-and-gate`（PR #42）。那条未合并前本分支不 rebase 到 main。

顺序是有讲究的：**宿主先完整可用**（能用 RPC 驱动、有用例守），界面再接。反过来会让界面
用例去替宿主证明不变量，而那正是 PR #42 里出过一次的错。

## 阶段 0：先把两个"仓里没有证据"的问题问清楚

- [ ] **T0.1 真机验证 Tauri 拖放**。`tauri.conf.json` 的 window 段没有设 `dragDropEnabled`
      （v2 默认 `true`，此时 OS 拖放接管会吞掉 HTML5 dragstart/dragover/drop）。仓里唯一
      依赖 HTML5 drop 的 `ComposerEditor.handleDrop` 没有任何用例覆盖它在真壳里生不生效。
      **起桌面端实测**：拖一个文件进输入框还灵不灵、一个 `draggable` 的 li 能不能拖动。
      结论写回 design D11。
- [ ] **T0.2 冒烟 PR #42**。起桌面端连发两句，确认不再卡在「排队中」。这是那条 PR 欠的
      Wire 第三项，在这里补掉。

## 阶段 1：宿主 —— 队列有身份、看得见

- [x] **T1.1** `QueuedInput` 加 `id` / `at`（宿主生成）。唯一构造点是 `ToposHost.submit`。
      Red：入队两句后 `list` 出来的两项 id 不同、`at` 单调不减。
- [x] **T1.2** `queue` 信封 + 按会话作用域投递（照 `emitFrame` 的 `attached` 过滤）。
      Red：两个监听器只有 attach 了该会话的那个收得到；未 attach 的一条都收不到。
      **这条断言是 D3 的全部要害**（用户原文不外发），必须有。
- [x] **T1.3** `attach` 时补发一条当前队列快照。Red：新监听器 attach 后立刻收到 `queue`，
      内容与此刻队列一致；队列为空时收到的是**空表**而不是不发（空表与缺席是两件事）。
- [x] **T1.4** 广播点补齐：入队、出队（`claimQueued`）、`requeueFront`、`clearQueue`、
      以及四条 RPC 各自之后。Red：每条路径后监听器收到的快照与 `SessionTable` 一致。
      注意 `requeueFront` 是最容易漏的一处。

## 阶段 2：宿主 —— 队列可操控

- [x] **T2.1** `session.queue.reorder(sessionId, ids[])`：按 id 匹配，认不出的忽略，
      没提到的保持原相对次序缀在后面。Red：含一个不存在 id 的请求不会丢掉任何真实项。
- [x] **T2.2** `session.queue.remove(sessionId, id)`。**掏空队列时必须把相位落回 `idle`**
      （复刻 `cancelQueuedInput` 那一半），否则复活「队列空了而相位停在排队中，屏幕上那条
      任务永远转着一个不会到来的圈」。Red 就照这句话写。
- [x] **T2.3** `session.queue.update(sessionId, id, text)`；命中带 `preapproval` 的项返回
      明确拒绝。Red：自动化排队项改文本被拒且 `preapproval` 原样保留。
- [x] **T2.4** 抽 `abortCurrentRun(sessionId, reason)`，`interruptSession` 改为
      `cancelQueuedInput` + 它。Red（回归）：`interrupt-reason-paths.test.ts` /
      `member-cancel-wire.test.ts` 现有断言全绿；新增一条断言 `abortCurrentRun` **不碰**
      `dispatching`。
- [x] **T2.5** `session.queue.promote(sessionId, id)` = 移到队首 + `abortCurrentRun`。
      Red 三条：其余排队项**一个不少**；被提上来那项是下一个跑的；当前轮尚未 `bindAbort`
      时回执如实说"尚未开始，已排到队首"而不是静默 ok。
- [x] **T2.6** 三条变更 RPC 在命中「派发中」时回 `{ok:false, reason:'already-dispatched'}`。
- [x] **T2.7** 变异检验：`reorder` 的"认不出的 id 忽略"改成"丢弃整条队列"、`promote` 里
      `abortCurrentRun` 换回 `interruptSession`——两个都必须被咬死。杀不死就把断言挪到有
      区分力的那一层，不是放宽它。

## 阶段 3：宿主 —— 用户那一帧发出去（D4）

- [x] **T3.1** `recordUserTurn` 改为记完即广播（按会话作用域）。
      Red：提交一句后，attach 着的监听器收到一条 `REPLAY_NOTICE_CODES.user` 的帧，
      `message` 是原文；排队的那一句在**轮到它**之前收不到。
- [x] **T3.2** 改写 `session-frames.ts` 的文件头。那份论证现在与代码相反，**留着比没有更
      有害**。写清：不广播的前提是"客户端自己画过一行"，而那条前提已由本提案移除。
- [x] **T3.3** 回归：`attach` 重复不重发（规矩二）仍成立；断线重连补发不产生双份气泡。

## 阶段 4：界面 —— 状态

- [x] **T4.1** `LiveState.queues: Record<sessionId, items>` + `queue` 信封分支，放新文件
      `session-queue.ts`（`live-state.ts` 只剩 25 行有效余量）。
      Red：`hydrate` / `archiveSession` 之后队列不丢（D9 那条 bug 的回归）。
- [x] **T4.2** `AgentEnvelope` 在 app 侧那份手抄副本加同一档，`parseClientEnvelope` 白名单
      逐字段重建。Red：字段缺失/类型不符的信封被整条丢弃而不是半截落地。

## 阶段 5：界面 —— 队列条

- [x] **T5.1** `ComposerQueue.tsx` 挂在 `ComposerDock`（**不进 `AppComposer`**）。
      折叠一行（计数 + 队首文本截断 + 立即执行 + 删除 + `⋯`）/ 展开列表。
      空队列**整条不渲染**（照 `ActiveDock` 的先例）。
- [x] **T5.2** 上移/下移按钮（先做，不依赖 T0.1 结论）。Red：`userEvent` 点击后回调收到的
      新顺序正确。
- [ ] **T5.3** 拖拽改序（依赖 T0.1）。Red：`fireEvent.dragStart/dragOver/drop` 断言回调
      收到的新顺序。断言落在**回调入参**上，不落 DOM 文案。
- [x] **T5.4** 行内编辑（`⋯` → 编辑内容）：保持原位不改序，Enter 保存 / Esc 取消。
- [x] **T5.5** 文案按 `rules/user-facing-copy.md` 过一遍：用「您」，计数写成
      `排队中 N 项`（与侧栏 `queued` 的「排队中」对齐），「立即执行」的 `title` 补出后果
      （会中止当前运行）。颜色只用 `tokens.css` 的变量，亮暗两档都要对。

## 阶段 6：界面 —— 发送入口与本地待发项

- [x] **T6.1** 圆钮语义改为 `hasDraft ? 发送 : (runInFlight ? 停止 : 禁用)`；`Enter` 同理。
      **必须同时改写**：`run-phase.ts` 文件头那段论证、`composer-busy.test.tsx`、
      `app.live.test.tsx` 的「思考中点发送钮走 interrupt」那条。改用例不是"让它变绿"，
      是**换一条规格**，注释要写清换的理由。
- [x] **T6.2** 有草稿时的停止入口：`Esc`（已做）。写进 `aria-keyshortcuts` 那一半没做——
      圆钮此刻画的是发送，挂上去会说成「发送的快捷键是 Esc」，见已知口子。
- [x] **T6.3（只做了一半）** `sendLive` 已不再往对话流里画，`lastUserText` 也照旧在任何
      `await` 之前写（`session-locked-takeover.test.tsx` 全绿）。**没做的是「本地待发项」**
      ——D4 原方案是把乐观项从 transcript **挪到**队列条，实际是直接删掉。后果见已知口子。
- [x] **T6.4** 失败路径：提交被拒时把原文放回输入框（`compose-prompt` 带 `keepRoute`）。
- [x] **T6.5** 帧到达时移除对应本地待发项、画成定稿气泡。Red：一次提交最终**恰好一条**
      用户行（不是两条）。

## 阶段 7：收口

- [x] **T7.1** Wire 自查：每条新增导出都有产线调用者；旧路径（`local-user` 那次 dispatch）
      已退役而不是留着不用。
- [x] **T7.2** 全量 `typecheck` / `lint` / `test`，两个包都跑。
- [ ] **T7.3** 真机冒烟：连发三句、拖拽改序、立即执行、编辑、删除，各走一遍。
- [x] **T7.4** 推送前独立 review（`git-workflow.md` 的硬门禁）。

## 已知口子（不在本次修，但要写在明处）

- **提交到宿主回话之间那段空窗**（T6.3 的另一半没做）：按下发送后编辑器当场清空，而
  队列快照 / 用户帧要等 `requireModel` + `adoptIfOnDisk` 两个 `await` 才回来，那几十
  毫秒里那句话不在屏幕上任何地方。D4 原方案的「本地待发项」是为它准备的，实现时被直接
  删掉了。**数据丢失那一半已经修掉**（下一条）——留下的只是短暂的视觉空窗。
- **`Esc` 这个停止入口还没被宣告出去**：圆钮此刻画的是发送，把 `Escape` 挂进它的
  `aria-keyshortcuts` 会说成「发送的快捷键是 Esc」。要么在排队条上给一个显式的停止入口，
  要么等圆钮那一摆重新设计。
- **拖拽改序没做**（T5.3），键盘可达的上移 / 下移已做。它卡在 T0.1：Tauri v2 的
  `dragDropEnabled` 缺省接管 OS 拖放会吞掉 HTML5 `dragstart`，而仓里唯一依赖它的地方
  （拖文件进输入框）没有任何用例证明它在真壳里还生效——这件事只有真机说得清。
- 「派发中」那几毫秒的变更拦不住，RPC 只保证**回执说实话**。
- 队列在宿主内存里，sidecar 重启即失。
- 多客户端同时拖拽后到者赢。
- 老客户端 + 新宿主会看到双份用户气泡（D4 的已知代价）。桌面端随包发布，
  `http-face.ts` / `daemon-endpoint.ts` 那条路上未评估。
- **用户气泡不再显示时刻**（实现时才发现，见 design D4 的已知代价）。协议没有合法字段
  能把"提交那一瞬"送到客户端，而帧头的 `ts` 不能顶替。要拿回来是一次独立的协议改动
  （给 `NoticeEvent` 加可选时刻，次版本 +1）。
- `GuiRow.at` 因此**眼下没有生产者**，只剩渲染层那句"没有就不摆"。字段与渲染都留着——
  它本来就要处理缺席，而删掉再加回来的代价更大；但这是一处明知的零生产者，记在这里。
