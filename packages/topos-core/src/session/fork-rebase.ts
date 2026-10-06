import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationCompletedPendingSeqOf,
  toolPresentationReceiptOf,
} from '../protocol/tool-presentation.js';
import type { StoredRecord } from '../store/types.js';
import {
  MODEL_PROJECTION_RECEIPT_TYPE,
  UI_PRESENTATION_RECEIPT_TYPE,
  projectionReceiptOf,
  type ModelProjectionV1,
} from '../protocol/projection-materialization.js';

import { inspectPresentationMaterialization } from './presentation-materialization.js';
import type { SessionEvent } from './types.js';
import {
  ProjectionMaterializationError,
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
} from './projection-materialization.js';

export class ForkRebaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForkRebaseError';
  }
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function fail(message: string): never {
  throw new ForkRebaseError(message);
}

function presentationBatchEnd(
  records: readonly StoredRecord<SessionEvent>[],
  pendingSeq: number,
): number | undefined {
  return records.find(
    (record) =>
      record.value.type === 'extension' &&
      record.value.extType === TOOL_PRESENTATION_COMPLETED_TYPE &&
      toolPresentationCompletedPendingSeqOf(record.value.payload) === pendingSeq,
  )?.seq;
}

/** 派生点不能切在 source、pending、receipt、completed 组成的已发布批次中间。 */
export function assertForkPresentationBoundary(
  records: readonly StoredRecord<SessionEvent>[],
  atSeq: number,
): void {
  for (const record of records) {
    if (
      record.value.type !== 'extension' ||
      record.value.extType !== TOOL_PRESENTATION_PENDING_TYPE
    ) {
      continue;
    }
    const completedSeq = presentationBatchEnd(records, record.seq);
    const sourceSeq = record.seq - 1;
    if (atSeq >= sourceSeq && (completedSeq === undefined || atSeq < completedSeq)) {
      fail(`派生位置 ${String(atSeq)} 截断了序号 ${String(sourceSeq)} 开始的展示物化批次。`);
    }
  }
}

function seqMappingOf(
  records: readonly StoredRecord<SessionEvent>[],
  childFirstSeq: number,
): ReadonlyMap<number, number> {
  if (!Number.isSafeInteger(childFirstSeq) || childFirstSeq < 1) {
    return fail('子会话首个种子序号必须是正安全整数。');
  }
  const mapping = new Map<number, number>();
  const childSeqs = new Set<number>();
  let previous = 0;
  records.forEach((record, offset) => {
    if (!Number.isSafeInteger(record.seq) || record.seq < 1 || record.seq <= previous) {
      fail(`父会话记录序号无效或重复：${String(record.seq)}。`);
    }
    const childSeq = childFirstSeq + offset;
    if (!Number.isSafeInteger(childSeq) || childSeqs.has(childSeq)) {
      fail(`子会话记录序号无效或重复：${String(childSeq)}。`);
    }
    mapping.set(record.seq, childSeq);
    childSeqs.add(childSeq);
    previous = record.seq;
  });
  return mapping;
}

function mappedSeq(mapping: ReadonlyMap<number, number>, parentSeq: number, label: string): number {
  return mapping.get(parentSeq) ?? fail(`${label} 引用了未复制的父会话序号 ${String(parentSeq)}。`);
}

function rebaseExtension(
  event: Extract<SessionEvent, { readonly type: 'extension' }>,
  mapping: ReadonlyMap<number, number>,
): SessionEvent {
  const payload = recordOf(event.payload);
  if (event.extType === TOOL_PRESENTATION_RECEIPT_TYPE) {
    const receipt = toolPresentationReceiptOf(event.payload);
    if (
      payload === undefined ||
      receipt?.targetSeq === undefined ||
      receipt.targetDigest === undefined
    ) {
      return fail('展示回执缺少可重绑的 targetSeq/targetDigest。');
    }
    return {
      ...event,
      payload: {
        ...payload,
        targetSeq: mappedSeq(mapping, receipt.targetSeq, '展示回执'),
      },
    };
  }
  if (event.extType === TOOL_PRESENTATION_COMPLETED_TYPE) {
    const pendingSeq = toolPresentationCompletedPendingSeqOf(event.payload);
    if (payload === undefined || pendingSeq === undefined) {
      return fail('展示完成标记缺少可重绑的 pendingSeq。');
    }
    return {
      ...event,
      payload: {
        ...payload,
        pendingSeq: mappedSeq(mapping, pendingSeq, '展示完成标记'),
      },
    };
  }
  if (event.modelProjection?.kind === 'operation') {
    return { ...event, modelProjection: rebaseProjection(event.modelProjection, mapping) };
  }
  return event;
}

function rebaseProjection(
  projection: ModelProjectionV1,
  mapping: ReadonlyMap<number, number>,
): ModelProjectionV1 {
  if (projection.kind !== 'operation' || projection.operation.kind !== 'replace') {
    return projection;
  }
  return {
    ...projection,
    operation: {
      ...projection.operation,
      replacesThroughSeq: mappedSeq(
        mapping,
        projection.operation.replacesThroughSeq,
        '持久替换边界',
      ),
    },
  };
}

function rebaseProjectionReceipt(
  event: Extract<SessionEvent, { type: 'extension' }>,
  mapping: ReadonlyMap<number, number>,
  targets: ReadonlyMap<number, SessionEvent>,
  childSessionId: string | undefined,
): SessionEvent {
  const receipt = projectionReceiptOf(event.payload);
  if (receipt === undefined) {
    return fail('持久投影回执结构无效，无法重绑。');
  }
  const targetSeq = mappedSeq(mapping, receipt.targetSeq, '持久投影回执');
  const target = targets.get(receipt.targetSeq) ?? fail('持久投影回执目标未复制。');
  const common = {
    ...receipt,
    sessionId: childSessionId ?? receipt.sessionId,
    targetSeq,
    targetEventDigest: canonicalSessionEventDigest(target),
  };
  return {
    ...event,
    payload:
      receipt.receiptKind === 'model-projection'
        ? { ...common, projection: rebaseProjection(receipt.projection, mapping) }
        : common,
  };
}

function rebaseEvent(event: SessionEvent, mapping: ReadonlyMap<number, number>): SessionEvent {
  if (event.type === 'compaction.summary') {
    return {
      ...event,
      replacesThroughSeq: mappedSeq(mapping, event.replacesThroughSeq, '压缩替换边界'),
    };
  }
  return event.type === 'extension' ? rebaseExtension(event, mapping) : event;
}

function assertCompletePresentation(records: readonly StoredRecord<SessionEvent>[], label: string) {
  const state = inspectPresentationMaterialization(records);
  if (state.conflicts.length > 0 || state.unresolved.length > 0) {
    fail(`${label}的展示物化批次不完整或互相冲突。`);
  }
}

/**
 * 先建立完整 parent→child 序号映射，再重绑已登记的序号引用。
 * 转换不解释或改写插件 payload；当前只处理平台的展示物化协议。
 */
export function rebaseForkRecords(
  records: readonly StoredRecord<SessionEvent>[],
  childFirstSeq: number,
  options: { readonly childSessionId?: string } = {},
): readonly SessionEvent[] {
  assertCompletePresentation(records, '父会话前缀');
  const mapping = seqMappingOf(records, childFirstSeq);
  const firstReceipt = records.find(
    (record) =>
      record.value.type === 'extension' &&
      (record.value.extType === MODEL_PROJECTION_RECEIPT_TYPE ||
        record.value.extType === UI_PRESENTATION_RECEIPT_TYPE),
  );
  if (firstReceipt?.value.type === 'extension') {
    const receipt = projectionReceiptOf(firstReceipt.value.payload);
    try {
      inspectProjectionMaterialization(receipt?.sessionId ?? '', records);
    } catch (error) {
      if (error instanceof ProjectionMaterializationError) {
        fail(error.message);
      }
      throw error;
    }
  }
  const initiallyRebased = records.map((record) => rebaseEvent(record.value, mapping));
  const targets = new Map(records.map((record, index) => [record.seq, initiallyRebased[index]!]));
  const events = records.map((_record, index) => {
    const event = initiallyRebased[index]!;
    return event.type === 'extension' &&
      (event.extType === MODEL_PROJECTION_RECEIPT_TYPE ||
        event.extType === UI_PRESENTATION_RECEIPT_TYPE)
      ? rebaseProjectionReceipt(event, mapping, targets, options.childSessionId)
      : event;
  });
  const childRecords = events.map((value, offset) => ({ seq: childFirstSeq + offset, value }));
  assertCompletePresentation(childRecords, '子会话种子');
  if (firstReceipt !== undefined) {
    try {
      inspectProjectionMaterialization(
        options.childSessionId ??
          projectionReceiptOf(
            firstReceipt.value.type === 'extension' ? firstReceipt.value.payload : {},
          )?.sessionId ??
          '',
        childRecords,
      );
    } catch (error) {
      if (error instanceof ProjectionMaterializationError) {
        fail(error.message);
      }
      throw error;
    }
  }
  return events;
}
