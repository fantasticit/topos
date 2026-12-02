import { filterHistoryRecords } from '@topos/core/session-history';
import { openSessionLog, type SessionEvent, type StoredRecord } from '@topos/core';
import type { ToposHost } from '../host.js';
import { requireTaskWorkspace, type TaskRef } from '../task-metadata.js';
import { HostError } from '../errors.js';
export type HistoryRecord = StoredRecord<SessionEvent>;
export interface MessageAnchor {
  seq: number;
  historyRevision: number;
  messageId: string;
}
export async function historyRecords(host: ToposHost, ref: TaskRef) {
  const workspace = await requireTaskWorkspace(host, ref);
  const log = openSessionLog({ store: workspace.events, sessionId: ref.sessionId });
  const records: HistoryRecord[] = [];
  let bytes = 0;
  for await (const record of log.read()) {
    bytes += Buffer.byteLength(JSON.stringify(record.value));
    if (records.length >= 100000 || bytes > 32 * 1024 * 1024) {
      throw new HostError('HISTORY_LIMIT', '任务历史过长。请导出任务后缩小处理范围。');
    }
    records.push(record);
  }
  return { log, records, historyRevision: records.at(-1)?.seq ?? 0 };
}
export function messageRows(records: readonly HistoryRecord[], revision: number) {
  return filterHistoryRecords(records).flatMap(({ seq, value }) => {
    if (value.type !== 'user.message' && value.type !== 'assistant.message') {
      return [];
    }
    return [
      {
        role: value.type === 'user.message' ? 'user' : 'assistant',
        text: value.text ?? '',
        anchor: { seq, historyRevision: revision, messageId: `log-${seq}` },
        ...(value.type === 'user.message'
          ? { attachments: value.attachments ?? [], inputId: value.inputId }
          : {}),
        at: value.at,
      },
    ];
  });
}
export async function readTaskHistory(host: ToposHost, ref: TaskRef) {
  const data = await historyRecords(host, ref);
  return {
    ref,
    historyRevision: data.historyRevision,
    ownerEpoch: host.lifecycleId,
    messages: messageRows(data.records, data.historyRevision),
  };
}
