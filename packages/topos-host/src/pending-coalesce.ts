/**
 * **参数接收进度只留最后一条。**
 *
 * `tool.pending` 说的是「模型正在生成这次调用的入参，已经收到多少字节」——一个进行时
 * 的计数，不是事实。实测一条真实会话：88 次工具调用产出 8753 条，单次最多 1397 条，
 * 每条只把计数推进约 9 个字节。屏幕上只有一个以 KB 为单位的数在动，人看不出 9 字节
 * 的差别，而这些帧一条不落地进了只追加的会话日志——那条日志 6.8 MB，其中 91% 是它们。
 *
 * 源头可以按字节档合并（插件自己的事），这里守的是另一半：**已经躺在日志与内存帧表里
 * 的那些**，以及任何将来又开始逐片播报的来源。
 *
 * ## 为什么是一个泛型而不是两份实现
 *
 * 这条规矩此前只有日志回放那条路有（`history-replay.ts` 的 `compactPresentationPending`），
 * 内存直连那条路没有。同一条会话因此两个走法：回放 921 条事件、客户端折叠 10 ms；
 * 内存直连 9734 帧、折叠 312 ms——**而两边折出来的行数完全相同**（295 行、17 块）。
 * 31 倍的差价买到的是同一张屏幕。两条路的元素形状不同（一边是日志记录，一边是帧），
 * 相同的只有「怎么从它身上取出那个 agent 事件」，所以取值那一步交给调用方。
 */

/** 只需要判别与分组的那两个字段；其余一概不看。 */
interface PendingLike {
  readonly type?: unknown;
  readonly callId?: unknown;
}

/**
 * 保留顺序地滤掉被后来者取代的参数接收进度。
 *
 * `eventOf` 答不出事件（不是封存的呈现帧、形状不认识）的元素**一律留下**：这条规矩只裁决
 * 它认得的那一种，拿不准时不动别人的东西。
 */
export function keepLatestPending<T>(
  items: readonly T[],
  eventOf: (item: T) => PendingLike | undefined,
  scopeOf: (item: T) => unknown = () => undefined,
): T[] {
  const latest = new Map<string, T>();
  const callIdOf = (item: T): string | undefined => {
    const event = eventOf(item);
    return event?.type === 'tool.pending' && typeof event.callId === 'string'
      ? JSON.stringify([scopeOf(item), event.callId])
      : undefined;
  };
  for (const item of items) {
    const callId = callIdOf(item);
    if (callId !== undefined) {
      latest.set(callId, item);
    }
  }
  return items.filter((item) => {
    const callId = callIdOf(item);
    return callId === undefined || latest.get(callId) === item;
  });
}
