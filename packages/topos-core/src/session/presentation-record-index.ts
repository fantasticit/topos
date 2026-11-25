import type { StoredRecord } from '../store/types.js';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  toolPresentationCompletedPendingSeqOf,
} from '../protocol/tool-presentation.js';
import type { SessionEvent } from './types.js';

/** 按序号定位区间，避免每个事务重新扫描整份日志。 */
function firstAfter(records: readonly StoredRecord<SessionEvent>[], seq: number): number {
  let low = 0;
  let high = records.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (records[middle]!.seq <= seq) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

function completionMarkers(records: readonly StoredRecord<SessionEvent>[]) {
  const markers = new Map<number, StoredRecord<SessionEvent>[]>();
  for (const record of records) {
    if (
      record.value.type !== 'extension' ||
      record.value.extType !== TOOL_PRESENTATION_COMPLETED_TYPE
    ) {
      continue;
    }
    const pendingSeq = toolPresentationCompletedPendingSeqOf(record.value.payload);
    if (pendingSeq !== undefined) {
      const group = markers.get(pendingSeq) ?? [];
      group.push(record);
      markers.set(pendingSeq, group);
    }
  }
  return markers;
}

export interface PresentationRecordIndex {
  readonly markers: ReadonlyMap<number, readonly StoredRecord<SessionEvent>[]>;
  /** 两端不包含，保留全部记录及重复序号，防止把无关记录漏出校验。 */
  between(from: number, to: number): readonly StoredRecord<SessionEvent>[];
}

/** 每次检查独立构建，不跨日志读取缓存完整性或载荷。 */
export function presentationRecordIndexOf(
  records: readonly StoredRecord<SessionEvent>[],
): PresentationRecordIndex {
  const markers = completionMarkers(records);
  let ordered: readonly StoredRecord<SessionEvent>[] | undefined;
  let positions: ReadonlyMap<StoredRecord<SessionEvent>, number> | undefined;
  return {
    markers,
    between(from, to) {
      if (ordered === undefined) {
        const monotonic = records.every(
          (record, at) => at === 0 || records[at - 1]!.seq <= record.seq,
        );
        ordered = monotonic ? records : [...records].sort((left, right) => left.seq - right.seq);
        if (!monotonic) {
          positions = new Map(records.map((record, at) => [record, at]));
        }
      }
      const result = ordered.slice(firstAfter(ordered, from), firstAfter(ordered, to - 1));
      // 正常日志已递增；对乱序输入仍保留旧 filter 的输入顺序。
      return positions === undefined
        ? result
        : result.sort((left, right) => positions!.get(left)! - positions!.get(right)!);
    },
  };
}
