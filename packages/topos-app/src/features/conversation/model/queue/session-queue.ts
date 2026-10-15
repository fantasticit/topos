import { type QueuedItem } from '@/platform/host/contracts/queued-item.js';

/** 按会话存的队列快照。 */
export type QueueSnapshots = Readonly<Record<string, readonly QueuedItem[]>>;

/** 正处在恢复空窗里的会话（S-APP-14）：归属插件本代还没发布过队列快照。 */
export type QueueRestoring = Readonly<Record<string, true>>;

/**
 * 这条会话此刻排着什么。**没听说过的会话就是空表**，不是 `undefined`——调用点是
 * 渲染，返回 `undefined` 只会把判空推到每一个用它的地方。
 */
export function queuedItemsOf(
  state: { readonly queues: QueueSnapshots },
  sessionId: string,
): readonly QueuedItem[] {
  return state.queues[sessionId] ?? [];
}

/** 整体替换这条会话那一份。 */
export function withQueueSnapshot(
  queues: QueueSnapshots,
  sessionId: string,
  items: readonly QueuedItem[],
): QueueSnapshots {
  return { ...queues, [sessionId]: items };
}

/**
 * 把一条 `queue` 信封落进直播状态。**整体替换**这条会话那一份。
 *
 * 泛型而不是直接收 `LiveState`：那会让 `live-state.ts` 与本文件互相 import。
 * 它只需要认识 `queues` 这一格。
 */
export function applyQueueEnvelope<
  S extends { readonly queues: QueueSnapshots; readonly queueRestoring: QueueRestoring },
>(state: S, sessionId: string, items: readonly QueuedItem[], restoring = false): S {
  const others = Object.fromEntries(
    Object.entries(state.queueRestoring).filter(([key]) => key !== sessionId),
  ) as QueueRestoring;
  return {
    ...state,
    queues: withQueueSnapshot(state.queues, sessionId, items),
    queueRestoring: restoring ? { ...others, [sessionId]: true } : others,
  };
}
