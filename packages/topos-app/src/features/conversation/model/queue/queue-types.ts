/**
 * 队列那三条变更的回执。
 *
 * **必须带回来，不能当 `void` 扔掉。** 宿主那一侧为「说得出失败是哪一种」专门把
 * 「刚被放行」与「根本没有这个 id」分开（`run-queue.ts` 的 `locate`）；回执一丢，那半个
 * 设计在界面上就等于不存在——用户点了「修改内容」，编辑框收起、文本一个字没变、屏幕上
 * 没有任何一处说得出为什么。那正是 `design.md` D7 要防的形态，只是把它从宿主挪到了界面。
 */
export interface QueueReceipt {
  readonly ok: boolean;
  /** 只有失败时有：`already-dispatched` / `not-found` / `preapproved`。 */
  readonly reason?: string | undefined;
  /** 只有 `promote` 有：**有没有真掐掉一轮**。`false` = 那一轮还没起来，已排到队首。 */
  readonly aborted?: boolean | undefined;
}
