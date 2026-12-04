import { type QueueReceipt } from '@/features/conversation/model/queue/queue-types.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/**
 * 逐字段重建回执。**认不出的形状当成成功**：老宿主对这几条方法回的是 `undefined`，
 * 那时按失败处理会凭空弹一句用户无从下手的错误。
 */
function receiptOf(raw: unknown): QueueReceipt {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: true };
  }
  const body = raw as { ok?: unknown; reason?: unknown; aborted?: unknown };
  return {
    ok: body.ok !== false,
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
    ...(typeof body.aborted === 'boolean' ? { aborted: body.aborted } : {}),
  };
}

/**
 * 队列控制面。**改序传全量身份**，与宿主同一种表达——出队随时可能发生，任何基于下标
 * 的说法在送达时都可能指错人。
 */
export async function reorderQueue(
  bridge: HostBridge,
  sessionId: string,
  ids: readonly string[],
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.reorder', { sessionId, ids }));
}

export async function removeQueued(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.remove', { sessionId, id }));
}

export async function updateQueued(
  bridge: HostBridge,
  sessionId: string,
  id: string,
  text: string,
  imageAttachmentPaths?: readonly string[],
): Promise<QueueReceipt> {
  return receiptOf(
    await bridge.call('session.queue.update', {
      sessionId,
      id,
      text,
      ...(imageAttachmentPaths === undefined ? {} : { imageAttachmentPaths }),
    }),
  );
}

export async function beginQueuedEdit(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.edit.start', { sessionId, id }));
}

export async function cancelQueuedEdit(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.edit.cancel', { sessionId, id }));
}

export async function promoteQueued(
  bridge: HostBridge,
  sessionId: string,
  id: string,
): Promise<QueueReceipt> {
  return receiptOf(await bridge.call('session.queue.promote', { sessionId, id }));
}
