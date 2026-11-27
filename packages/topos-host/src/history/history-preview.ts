import { createHash, randomUUID } from 'node:crypto';
import {
  filterHistoryRecords,
  historyRevisionOf,
  historyRevisionEvent,
} from '@topos/core/session-history';
import type { ToposHost } from '../host.js';
import type { TaskRef } from '../task-metadata.js';
import { HostError } from '../errors.js';
import { preferenceDocuments } from '../preference-documents.js';
import { historyRecords, type MessageAnchor, type HistoryRecord } from './history-read.js';
export type HistoryOperation = 'edit-last' | 'delete-message' | 'fork' | 'rewind';
export interface HistoryPreview {
  previewId: string;
  ref: TaskRef;
  operation: HistoryOperation;
  historyRevision: number;
  anchor: MessageAnchor;
  removedSeqs: number[];
  boundary: number;
  expiresAt: number;
  draft?: { text: string; attachments: unknown[] };
  filesCapability: 'unavailable';
}
export const historyKey = (prefix: string, id: string) =>
  `${prefix}/${createHash('sha256').update(id).digest('hex')}.json`;
export function assertHistoryIdle(host: ToposHost, ref: TaskRef) {
  const live = host.sessions.get(ref.sessionId);
  if (
    live !== undefined &&
    (live.workspaceId !== ref.workspaceId ||
      !['idle', 'error'].includes(live.phase) ||
      live.inputQueue.length > 0 ||
      live.dispatchingId !== undefined ||
      host.requests.list(ref.sessionId).length > 0)
  ) {
    throw new HostError(
      'HISTORY_BUSY',
      '当前任务仍有运行或待处理输入。请先停止运行并处理待确认事项后重试。',
    );
  }
}
function mutable(record: HistoryRecord) {
  return !record.value.type.startsWith('session.') && historyRevisionOf(record.value) === undefined;
}
function plan(
  records: readonly HistoryRecord[],
  anchor: MessageAnchor,
  operation: HistoryOperation,
) {
  const visible = filterHistoryRecords(records);
  const index = visible.findIndex((r) => r.seq === anchor.seq);
  const target = visible[index];
  if (
    target === undefined ||
    !['user.message', 'assistant.message'].includes(target.value.type) ||
    anchor.messageId !== `log-${anchor.seq}`
  ) {
    throw new HostError('HISTORY_ANCHOR', '消息位置已失效。请刷新任务后重新选择。');
  }
  const nextUser =
    visible.slice(index + 1).find((r) => r.value.type === 'user.message')?.seq ??
    Number.POSITIVE_INFINITY;
  const latestUser = [...visible].reverse().find((r) => r.value.type === 'user.message');
  if (
    operation === 'edit-last' &&
    (target.value.type !== 'user.message' || target.seq !== latestUser?.seq)
  ) {
    throw new HostError('HISTORY_NOT_LAST', '该消息不是最后一条提问。请从该消息创建分支后修改。');
  }
  const boundary = target.value.type === 'user.message' ? target.seq - 1 : nextUser - 1;
  const safeBoundary = Number.isFinite(boundary) ? boundary : (records.at(-1)?.seq ?? 0);
  const turnStart =
    [...visible.slice(0, index)].reverse().find((r) => r.value.type === 'user.message')?.seq ??
    target.seq;
  const removed = visible
    .filter((r) => {
      if (!mutable(r)) {
        return false;
      }
      if (operation === 'delete-message') {
        return target.value.type === 'user.message'
          ? r.seq === target.seq
          : r.seq > turnStart && r.seq < nextUser && r.value.type !== 'user.message';
      }
      return operation !== 'fork' && r.seq >= target.seq;
    })
    .map((r) => r.seq);
  return {
    boundary: safeBoundary,
    removedSeqs: removed,
    ...(target.value.type === 'user.message'
      ? { draft: { text: target.value.text, attachments: [...(target.value.attachments ?? [])] } }
      : {}),
  };
}
export async function previewTaskHistory(
  host: ToposHost,
  ref: TaskRef,
  anchor: MessageAnchor,
  operation: HistoryOperation,
) {
  if (
    !['edit-last', 'delete-message', 'fork', 'rewind'].includes(operation) ||
    anchor === null ||
    typeof anchor !== 'object'
  ) {
    throw new HostError('INVALID_PARAMS', '历史操作参数无效。请重新选择消息。');
  }
  if (operation !== 'fork') {
    assertHistoryIdle(host, ref);
  }
  const data = await historyRecords(host, ref);
  if (data.historyRevision !== anchor.historyRevision) {
    throw new HostError('HISTORY_CONFLICT', '任务历史已变化。请刷新后重新预览。');
  }
  const live = host.sessions.get(ref.sessionId);
  if (
    operation === 'fork' &&
    live !== undefined &&
    live.phase !== 'idle' &&
    live.phase !== 'error' &&
    !data.records.some((r) => r.seq > anchor.seq && r.value.type === 'run.settled')
  ) {
    throw new HostError('HISTORY_UNSTABLE', '这条消息尚未稳定保存。请选择已完成的轮次后分叉。');
  }
  const preview: HistoryPreview = {
    previewId: randomUUID(),
    ref,
    operation,
    historyRevision: data.historyRevision,
    anchor,
    ...plan(data.records, anchor, operation),
    expiresAt: Date.now() + 300000,
    filesCapability: 'unavailable',
  };
  if (operation !== 'fork') {
    try {
      filterHistoryRecords([
        ...data.records,
        {
          seq: data.historyRevision + 1,
          value: historyRevisionEvent(preview.previewId, preview.removedSeqs),
        },
      ]);
    } catch {
      throw new HostError(
        'HISTORY_COMPACTED',
        '该范围已被持久摘要覆盖，无法安全局部修改。请保留原任务并创建新任务继续。',
      );
    }
  }
  await preferenceDocuments(host).write(
    historyKey('history-previews', preview.previewId),
    JSON.stringify(preview),
  );
  return preview;
}
