/**
 * **把排队条接到宿主上**：当前会话排着什么、以及对它的四种操作。
 *
 * 做成一个 port 而不是往每一层加五个 props，与 `SummonPort` / `TeamPicker` 同一模式：
 * `App → AppShell → ComposerDock → ComposerQueue` 这条链上每一层只多认识一个名字。
 *
 * **没连上后台服务、或者还没有当前会话时返回 `undefined`**，那一档 `ComposerQueue`
 * 整个不渲染——摆一根点了没反应的条比不摆更糟。
 */
import { useMemo } from 'react';

import type { ComposerQueueProps } from './ComposerQueue.js';
import type { HostBridge } from './host-bridge.js';
import { promoteQueued, removeQueued, reorderQueue, updateQueued } from './host-commands.js';
import { queuedItemsOf, type QueueSnapshots } from './session-queue.js';

/** 排队条要的全部东西。形状与 `ComposerQueue` 的入参一致，好让它一行接上去。 */
export type SessionQueuePort = ComposerQueueProps;

export function useSessionQueue(
  bridge: HostBridge | undefined,
  sessionId: string | null,
  queues: QueueSnapshots,
): SessionQueuePort | undefined {
  return useMemo(() => {
    if (bridge === undefined || sessionId === null) {
      return undefined;
    }
    const items = queuedItemsOf({ queues }, sessionId);
    /*
     * **四条都是发出去就不管**：屏幕上那一份以随后广播回来的队列快照为准，而不是
     * 以"我点过什么"为准。宿主是唯一真相源，本地乐观改一遍只会在它拒绝时（那一项
     * 刚被放行、或者带着预先批准）留下一个与事实不符的列表。
     */
    return {
      items,
      onPromote: (id) => {
        void promoteQueued(bridge, sessionId, id);
      },
      onRemove: (id) => {
        void removeQueued(bridge, sessionId, id);
      },
      onUpdate: (id, text) => {
        void updateQueued(bridge, sessionId, id, text);
      },
      onReorder: (ids) => {
        void reorderQueue(bridge, sessionId, ids);
      },
    };
  }, [bridge, sessionId, queues]);
}
