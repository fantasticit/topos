import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationCompletedPendingSeqOf,
  toolPresentationPendingOf,
  toolPresentationReceiptOf,
  type PendingToolPresentation,
  type ToolPresentationPending,
  type ToolPresentationReceipt,
} from '../protocol/tool-presentation.js';
import type { StoredRecord } from '../store/types.js';

import { digestOf } from './provenance.js';
import { canonicalSessionEventDigest } from './projection-materialization.js';
import type { SessionEvent } from './types.js';

export interface PendingPresentationRecord {
  readonly record: StoredRecord<SessionEvent>;
  readonly pending: ToolPresentationPending;
  readonly source: StoredRecord<SessionEvent>;
}

export interface PresentationMaterializationState {
  readonly unresolved: readonly PendingPresentationRecord[];
  readonly completed: ReadonlySet<number>;
  readonly verifiedReceiptSeqs: ReadonlySet<number>;
  readonly conflictedPending: ReadonlySet<number>;
  readonly conflicts: readonly string[];
}

function descriptorDigestOf(call: PendingToolPresentation): string {
  return digestOf({
    owner: call.owner,
    toolName: call.toolName,
    uiPresentation: call.uiPresentation,
  });
}

function receiptMatches(
  call: PendingToolPresentation,
  sourceSeq: number,
  targetDigest: string,
  value: SessionEvent,
): boolean {
  if (value.type !== 'extension' || value.extType !== TOOL_PRESENTATION_RECEIPT_TYPE) {
    return false;
  }
  const receipt = toolPresentationReceiptOf(value.payload);
  return (
    receipt?.callId === call.callId &&
    receipt.toolName === call.toolName &&
    receipt.owner === call.owner &&
    receipt.descriptorDigest === call.descriptorDigest &&
    receipt.targetSeq === sourceSeq &&
    receipt.targetDigest === targetDigest &&
    digestOf({
      owner: receipt.owner,
      toolName: receipt.toolName,
      uiPresentation: receipt.uiPresentation,
    }) === call.descriptorDigest
  );
}

function receiptIdentity(receipt: ToolPresentationReceipt): string | undefined {
  return receipt.targetSeq === undefined
    ? undefined
    : `${receipt.targetSeq}\u0000${receipt.callId}`;
}

function persistentReceiptOf(value: SessionEvent): ToolPresentationReceipt | undefined {
  if (value.type !== 'extension' || value.extType !== TOOL_PRESENTATION_RECEIPT_TYPE) {
    return undefined;
  }
  const receipt = toolPresentationReceiptOf(value.payload);
  return receipt?.targetSeq === undefined || receipt.targetDigest === undefined
    ? undefined
    : receipt;
}

function validCompletionReceiptSeqs(
  records: readonly StoredRecord<SessionEvent>[],
  pendingRecord: StoredRecord<SessionEvent>,
  pending: ToolPresentationPending,
  completedRecord: StoredRecord<SessionEvent>,
): readonly number[] | undefined {
  const between = records.filter(
    (record) => record.seq > pendingRecord.seq && record.seq < completedRecord.seq,
  );
  if (between.length !== pending.calls.length) {
    return undefined;
  }
  const matched = pending.calls.map((call) =>
    between.filter((record) =>
      receiptMatches(call, pendingRecord.seq - 1, pending.targetDigest, record.value),
    ),
  );
  return matched.every((recordsForCall) => recordsForCall.length === 1)
    ? matched.map((recordsForCall) => recordsForCall[0]!.seq)
    : undefined;
}

function indexReceipts(records: readonly StoredRecord<SessionEvent>[]): {
  readonly receipts: ReadonlyMap<number, ToolPresentationReceipt>;
  readonly conflictedPending: Set<number>;
  readonly conflicts: string[];
} {
  const receipts = new Map<number, ToolPresentationReceipt>();
  const conflictedPending = new Set<number>();
  const conflicts: string[] = [];
  const receiptBytesByIdentity = new Map<string, string>();
  for (const record of records) {
    if (
      record.value.type !== 'extension' ||
      record.value.extType !== TOOL_PRESENTATION_RECEIPT_TYPE
    ) {
      continue;
    }
    const receipt = persistentReceiptOf(record.value);
    const identity = receipt === undefined ? undefined : receiptIdentity(receipt);
    if (receipt === undefined || identity === undefined) {
      conflicts.push(`receipt-malformed:${record.seq}`);
      continue;
    }
    receipts.set(record.seq, receipt);
    const canonicalBytes = digestOf(receipt);
    const previous = receiptBytesByIdentity.get(identity);
    if (previous !== undefined && previous !== canonicalBytes) {
      conflicts.push(`receipt-identity:${identity}`);
      conflictedPending.add(receipt.targetSeq! + 1);
      continue;
    }
    receiptBytesByIdentity.set(identity, canonicalBytes);
  }
  return { receipts, conflictedPending, conflicts };
}

function completedOrphanConflicts(
  records: readonly StoredRecord<SessionEvent>[],
  pendingSeqs: ReadonlySet<number>,
): readonly string[] {
  return records.flatMap((record) => {
    if (
      record.value.type !== 'extension' ||
      record.value.extType !== TOOL_PRESENTATION_COMPLETED_TYPE
    ) {
      return [];
    }
    const pendingSeq = toolPresentationCompletedPendingSeqOf(record.value.payload);
    return pendingSeq === undefined || !pendingSeqs.has(pendingSeq)
      ? [`completed-orphan:${record.seq}`]
      : [];
  });
}

/** 从持久日志重建 publication gate；completed 只有在完整 receipt 集合有效时才解封。 */
export function inspectPresentationMaterialization(
  records: readonly StoredRecord<SessionEvent>[],
): PresentationMaterializationState {
  const bySeq = new Map(records.map((record) => [record.seq, record] as const));
  const completed = new Set<number>();
  const verifiedReceiptSeqs = new Set<number>();
  const unresolved: PendingPresentationRecord[] = [];
  const indexed = indexReceipts(records);
  const conflictedPending = indexed.conflictedPending;
  const conflicts = indexed.conflicts;
  const receipts = indexed.receipts;
  const pendingSeqs = new Set(
    records
      .filter(
        (record) =>
          record.value.type === 'extension' &&
          record.value.extType === TOOL_PRESENTATION_PENDING_TYPE,
      )
      .map((record) => record.seq),
  );
  conflicts.push(...completedOrphanConflicts(records, pendingSeqs));
  for (const record of records) {
    if (
      record.value.type !== 'extension' ||
      record.value.extType !== TOOL_PRESENTATION_PENDING_TYPE
    ) {
      continue;
    }
    const pending = toolPresentationPendingOf(record.value.payload);
    const source = bySeq.get(record.seq - 1);
    if (
      pending === undefined ||
      source?.value.type !== 'assistant.message' ||
      canonicalSessionEventDigest(source.value) !== pending.targetDigest ||
      pending.calls.some((call) => descriptorDigestOf(call) !== call.descriptorDigest)
    ) {
      conflicts.push(`pending:${record.seq}`);
      conflictedPending.add(record.seq);
      continue;
    }
    const markers = records.filter(
      (candidate) =>
        candidate.value.type === 'extension' &&
        candidate.value.extType === TOOL_PRESENTATION_COMPLETED_TYPE &&
        toolPresentationCompletedPendingSeqOf(candidate.value.payload) === record.seq,
    );
    if (markers.length > 1) {
      conflicts.push(`completed-duplicate:${record.seq}`);
      conflictedPending.add(record.seq);
      continue;
    }
    const marker = markers[0];
    if (marker !== undefined) {
      const receiptSeqs = validCompletionReceiptSeqs(records, record, pending, marker);
      if (receiptSeqs !== undefined) {
        completed.add(record.seq);
        receiptSeqs.forEach((seq) => verifiedReceiptSeqs.add(seq));
      } else {
        conflicts.push(`receipt-set:${record.seq}`);
        conflictedPending.add(record.seq);
      }
      continue;
    }
    unresolved.push({ record, pending, source });
  }
  for (const [seq, receipt] of receipts) {
    if (!verifiedReceiptSeqs.has(seq)) {
      conflicts.push(`receipt-orphan:${seq}`);
      conflictedPending.add(receipt.targetSeq! + 1);
    }
  }
  for (const pendingSeq of conflictedPending) {
    completed.delete(pendingSeq);
  }
  return { unresolved, completed, verifiedReceiptSeqs, conflictedPending, conflicts };
}
