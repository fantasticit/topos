import type { SessionEvent, StoredRecord } from '@topos/core';
import { toolPresentationReceiptOf } from '@topos/core/protocol';

/** 实时回执的运行、调用与 owner 共同确认本次内存补发已经包含的展示。 */
function keyOf(runId: string, callId: string, owner?: string): string {
  return JSON.stringify([runId, callId, owner ?? 'topos.runtime']);
}

export function memoryReceiptKeys(frames: readonly unknown[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const raw of frames) {
    // 内存保存内部帧，不能再次送入线上 codec，否则逃生舱会被重复包裹。
    if (
      typeof raw !== 'object' ||
      raw === null ||
      !('event' in raw) ||
      !('runId' in raw) ||
      typeof raw.runId !== 'string'
    ) {
      continue;
    }
    const receipt = toolPresentationReceiptOf(raw.event);
    if (receipt !== undefined) {
      keys.add(keyOf(raw.runId, receipt.callId, receipt.owner));
    }
  }
  return keys;
}

function sourceRunIds(records: readonly StoredRecord<SessionEvent>[]): ReadonlyMap<number, string> {
  const runs = new Map<number, string>();
  let runId: string | undefined;
  for (const record of records) {
    const event = record.value;
    if (event.type === 'run.model') {
      runId = event.runId;
    } else if (event.type === 'run.settled' && event.runId === runId) {
      runId = undefined;
    } else if (event.type === 'assistant.message' && runId !== undefined) {
      runs.set(record.seq, runId);
    }
  }
  return runs;
}

/** 只有原运行的全部展示回执已实际补发，才省略完整完成批次；来源不明时仍交付。 */
export function receivedMaterializations(
  records: readonly StoredRecord<SessionEvent>[],
  batches: readonly (readonly StoredRecord<SessionEvent>[])[],
  keys: ReadonlySet<string>,
): ReadonlySet<number> {
  const runs = sourceRunIds(records);
  const received = new Set<number>();
  for (const batch of batches) {
    const source = batch[0];
    const runId = source === undefined ? undefined : runs.get(source.seq);
    const receipts = batch.flatMap(({ value }) => {
      const receipt =
        value.type === 'extension' ? toolPresentationReceiptOf(value.payload) : undefined;
      return receipt === undefined ? [] : [receipt];
    });
    if (
      runId !== undefined &&
      receipts.length > 0 &&
      receipts.every((receipt) => keys.has(keyOf(runId, receipt.callId, receipt.owner)))
    ) {
      received.add(batch.at(-1)!.seq);
    }
  }
  return received;
}
