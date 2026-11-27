import type { StoredRecord } from '../store/types.js';
import type { ExtensionEvent, SessionEvent } from './types.js';

/** 历史修订只追加遮蔽事实；原始记录继续可供审计。 */
export const HISTORY_REVISION_TYPE = 'session.history.revision';
export interface HistoryRevision {
  readonly operationId: string;
  readonly removedSeqs: readonly number[];
}
export function historyRevisionOf(event: SessionEvent): HistoryRevision | undefined {
  if (event.type !== 'extension' || event.extType !== HISTORY_REVISION_TYPE) {
    return undefined;
  }
  const value = event.payload as Partial<HistoryRevision> | null;
  if (
    value === null ||
    typeof value !== 'object' ||
    typeof value.operationId !== 'string' ||
    value.operationId.length === 0 ||
    !Array.isArray(value.removedSeqs) ||
    value.removedSeqs.length > 100000 ||
    !value.removedSeqs.every((seq) => Number.isSafeInteger(seq) && seq > 0)
  ) {
    throw new TypeError('历史修订记录无效。');
  }
  return value as HistoryRevision;
}
export function historyRevisionEvent(
  operationId: string,
  removedSeqs: readonly number[],
): ExtensionEvent {
  return {
    type: 'extension',
    extType: HISTORY_REVISION_TYPE,
    payload: { operationId, removedSeqs },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'none' },
  };
}
export function filterHistoryRecords(
  records: readonly StoredRecord<SessionEvent>[],
): readonly StoredRecord<SessionEvent>[] {
  const removed = new Set<number>();
  const bySeq = new Map(records.map((record) => [record.seq, record.value]));
  for (const record of records) {
    const revision = historyRevisionOf(record.value);
    if (revision === undefined) {
      continue;
    }
    for (const seq of revision.removedSeqs) {
      const event = bySeq.get(seq);
      if (
        seq >= record.seq ||
        event === undefined ||
        event.type.startsWith('session.') ||
        historyRevisionOf(event) !== undefined
      ) {
        throw new TypeError('历史修订引用超出边界或指向受保护记录。');
      }
      removed.add(seq);
    }
  }
  const visible = records.filter((record) => !removed.has(record.seq));
  for (const record of visible) {
    const event = record.value;
    if (event.type === 'extension' && event.modelProjection?.kind === 'operation') {
      const operation = event.modelProjection.operation;
      if (
        operation.kind === 'replace' &&
        [...removed].some((seq) => seq <= operation.replacesThroughSeq)
      ) {
        throw new TypeError('修订范围已被持久摘要覆盖，不能安全局部修改。');
      }
    }
  }
  return visible;
}
