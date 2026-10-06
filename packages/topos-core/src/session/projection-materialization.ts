import {
  MODEL_PROJECTION_RECEIPT_TYPE,
  UI_PRESENTATION_RECEIPT_TYPE,
  projectionReceiptOf,
  modelProjectionOf,
  uiPresentationOf,
  type ModelProjectionV1,
  type ProjectionReceiptV1,
  type UiPresentationV1,
} from '../protocol/projection-materialization.js';
import type { StoredRecord } from '../store/types.js';

import { digestOf } from './provenance.js';
import type { SessionEvent, SessionId } from './types.js';

export type ProjectionMaterializationErrorCode =
  'PROJECTION_PENDING' | 'PROJECTION_MATERIALIZATION_CONFLICT';

export class ProjectionMaterializationError extends Error {
  readonly code: ProjectionMaterializationErrorCode;

  constructor(code: ProjectionMaterializationErrorCode, message: string) {
    super(message);
    this.name = 'ProjectionMaterializationError';
    this.code = code;
  }
}

export interface ProjectionMaterializationIndex {
  readonly modelByTarget: ReadonlyMap<number, ModelProjectionV1>;
  readonly uiByTarget: ReadonlyMap<number, UiPresentationV1>;
  readonly receiptSeqs: ReadonlySet<number>;
}

/** 所有 target 身份共用这一份摘要算法；事件发生时刻不属于事实身份。 */
export function canonicalSessionEventDigest(event: SessionEvent): string {
  const withoutAt = Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'at'));
  return digestOf(withoutAt);
}

function conflict(message: string): never {
  throw new ProjectionMaterializationError('PROJECTION_MATERIALIZATION_CONFLICT', message);
}

function receiptEventOf(event: SessionEvent): ProjectionReceiptV1 | undefined {
  if (
    event.type !== 'extension' ||
    (event.extType !== MODEL_PROJECTION_RECEIPT_TYPE &&
      event.extType !== UI_PRESENTATION_RECEIPT_TYPE)
  ) {
    return undefined;
  }
  const receipt = projectionReceiptOf(event.payload);
  if (receipt === undefined || receipt.type !== event.extType) {
    return conflict(`投影回执 ${event.extType} 的结构无效。`);
  }
  return receipt;
}

function identityOf(receipt: ProjectionReceiptV1): string {
  return [
    receipt.receiptKind,
    receipt.sessionId,
    receipt.targetSeq,
    receipt.targetEventDigest,
  ].join('\u0000');
}

function targetKindOf(receipt: ProjectionReceiptV1): string {
  return `${receipt.receiptKind}\u0000${receipt.targetSeq}`;
}

interface MutableIndex {
  readonly modelByTarget: Map<number, ModelProjectionV1>;
  readonly uiByTarget: Map<number, UiPresentationV1>;
  readonly receiptSeqs: Set<number>;
  readonly canonicalByIdentity: Map<string, string>;
  readonly identityByTargetKind: Map<string, string>;
}

function indexInline(records: readonly StoredRecord<SessionEvent>[], index: MutableIndex): void {
  for (const record of records) {
    if (record.value.type !== 'extension') {
      continue;
    }
    if (Object.hasOwn(record.value, 'modelProjection')) {
      const projection = modelProjectionOf(record.value.modelProjection);
      if (projection === undefined) {
        conflict(`事件 ${String(record.seq)} 的内联模型判定无效。`);
      }
      index.modelByTarget.set(record.seq, projection);
    }
    if (Object.hasOwn(record.value, 'uiPresentation')) {
      const presentation = uiPresentationOf(record.value.uiPresentation);
      if (presentation === undefined) {
        conflict(`事件 ${String(record.seq)} 的内联展示判定无效。`);
      }
      index.uiByTarget.set(record.seq, presentation);
    }
  }
}

function recordReceipt(
  record: StoredRecord<SessionEvent>,
  receipt: ProjectionReceiptV1,
  index: MutableIndex,
): void {
  const identity = identityOf(receipt);
  const targetKind = targetKindOf(receipt);
  const previousIdentity = index.identityByTargetKind.get(targetKind);
  if (previousIdentity !== undefined && previousIdentity !== identity) {
    conflict(`目标 ${String(receipt.targetSeq)} 的 ${receipt.receiptKind} 回执身份冲突。`);
  }
  index.identityByTargetKind.set(targetKind, identity);
  const canonical = canonicalSessionEventDigest(record.value);
  const previous = index.canonicalByIdentity.get(identity);
  if (previous !== undefined && previous !== canonical) {
    conflict(`投影回执身份 ${identity} 出现不同 canonical bytes。`);
  }
  index.canonicalByIdentity.set(identity, canonical);
  index.receiptSeqs.add(record.seq);
}

function applyReceipt(receipt: ProjectionReceiptV1, index: MutableIndex): void {
  if (receipt.receiptKind === 'model-projection') {
    const inline = index.modelByTarget.get(receipt.targetSeq);
    if (inline !== undefined && digestOf(inline) !== digestOf(receipt.projection)) {
      conflict(`目标 ${String(receipt.targetSeq)} 的内联模型判定与回执冲突。`);
    }
    index.modelByTarget.set(receipt.targetSeq, receipt.projection);
    return;
  }
  const inline = index.uiByTarget.get(receipt.targetSeq);
  if (inline !== undefined && digestOf(inline) !== digestOf(receipt.presentation)) {
    conflict(`目标 ${String(receipt.targetSeq)} 的内联展示判定与回执冲突。`);
  }
  index.uiByTarget.set(receipt.targetSeq, receipt.presentation);
}

function indexReceipts(
  sessionId: SessionId,
  records: readonly StoredRecord<SessionEvent>[],
  index: MutableIndex,
): void {
  const bySeq = new Map(records.map((record) => [record.seq, record] as const));
  for (const record of records) {
    const receipt = receiptEventOf(record.value);
    if (receipt === undefined) {
      continue;
    }
    if (receipt.sessionId !== sessionId) {
      conflict(`投影回执 ${String(record.seq)} 绑定了另一会话。`);
    }
    const target = bySeq.get(receipt.targetSeq);
    if (target === undefined || receiptEventOf(target.value) !== undefined) {
      conflict(`投影回执 ${String(record.seq)} 指向不存在或非法的目标。`);
    }
    if (canonicalSessionEventDigest(target.value) !== receipt.targetEventDigest) {
      conflict(`投影回执 ${String(record.seq)} 的目标摘要不匹配。`);
    }
    recordReceipt(record, receipt, index);
    applyReceipt(receipt, index);
  }
}

function assertClaimedComplete(
  records: readonly StoredRecord<SessionEvent>[],
  claimedEventTypes: ReadonlySet<string>,
  index: MutableIndex,
): void {
  for (const record of records) {
    if (
      record.value.type === 'extension' &&
      claimedEventTypes.has(record.value.extType) &&
      (!index.modelByTarget.has(record.seq) || !index.uiByTarget.has(record.seq))
    ) {
      throw new ProjectionMaterializationError(
        'PROJECTION_PENDING',
        `已验证归属的事件 ${record.value.extType}#${String(record.seq)} 尚缺持久投影回执。`,
      );
    }
  }
}

/**
 * 只从日志字节建立索引。claimedEventTypes 必须来自调用方已经验证的 ownership snapshot；
 * Core 不持有 owner 表，也不按事件名前缀猜归属。
 */
export function inspectProjectionMaterialization(
  sessionId: SessionId,
  records: readonly StoredRecord<SessionEvent>[],
  claimedEventTypes: ReadonlySet<string> = new Set(),
): ProjectionMaterializationIndex {
  const index: MutableIndex = {
    modelByTarget: new Map(),
    uiByTarget: new Map(),
    receiptSeqs: new Set(),
    canonicalByIdentity: new Map(),
    identityByTargetKind: new Map(),
  };
  indexInline(records, index);
  indexReceipts(sessionId, records, index);
  assertClaimedComplete(records, claimedEventTypes, index);
  return index;
}
