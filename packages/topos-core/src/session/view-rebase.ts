import type { StoredRecord } from '../store/types.js';
import type { SessionEvent } from './types.js';
import type { ViewCommitEvent, ViewEdit } from './view-types.js';
import { userReceiptOf, segmentReceiptOf } from './source-receipts.js';

/** 引用重绑后机械表示也必须重建；原件对象与历史事实正文保持不可变。 */
export function rebaseViewEdits(
  event: ViewCommitEvent,
  mapping: ReadonlyMap<number, number>,
  records: readonly StoredRecord<SessionEvent>[],
): readonly ViewEdit[] {
  return event.edits.map((edit) => {
    const sources = edit.sources.map((source) => ({ ...source, seq: mapping.get(source.seq)! }));
    if (sources.some((source) => source.seq === undefined)) {
      throw new Error('视图来源未复制。');
    }
    if (edit.kind === 'user') {
      const raw = records.find((record) => record.seq === edit.sources[0]?.seq);
      if (raw?.value.type !== 'user.message') {
        throw new Error('用户原文不存在。');
      }
      return {
        ...edit,
        sources,
        text: userReceiptOf({ seq: sources[0]!.seq, value: raw.value }, edit.archive),
      };
    }
    if (edit.kind === 'segment') {
      return { ...edit, sources, text: segmentReceiptOf(sources, edit.archive, edit.summary) };
    }
    return { ...edit, sources };
  });
}
