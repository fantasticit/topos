import { historyRevisionOf, historyRevisionEvent } from './history-revision.js';
import { rebaseViewEdits } from './view-rebase.js';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationCompletedPendingSeqOf,
  toolPresentationReceiptOf,
} from '../protocol/tool-presentation.js';
import type { StoredRecord } from '../store/types.js';
import type { ModelProjectionV1 } from '../protocol/projection-materialization.js';

import { inspectPresentationMaterialization } from './presentation-materialization.js';
import type { SessionEvent } from './types.js';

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
  const revision = historyRevisionOf(event);
  if (revision !== undefined) {
    return historyRevisionEvent(
      revision.operationId,
      revision.removedSeqs.map((seq) => mappedSeq(mapping, seq, '历史修订')),
    );
  }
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

function rebaseEvent(
  event: SessionEvent,
  mapping: ReadonlyMap<number, number>,
  parent?: string,
  child?: string,
  sourceSeq?: number,
  records: readonly StoredRecord<SessionEvent>[] = [],
): SessionEvent {
  if (
    event.type === 'session.view-commit' &&
    event.sourceSessionId === parent &&
    child !== undefined
  ) {
    if (event.baseThroughSeq !== (sourceSeq ?? 0) - 1) {
      return event;
    }
    return {
      ...event,
      sourceSessionId: child,
      baseThroughSeq: mappedSeq(mapping, event.baseThroughSeq, '视图基准'),
      edits: rebaseViewEdits(event, mapping, records),
    };
  }
  if (
    event.type === 'session.tool-output-receipts' &&
    event.version === 1 &&
    event.baseThroughSeq === (sourceSeq ?? 0) - 1 &&
    event.sourceSessionId === parent &&
    child !== undefined
  ) {
    return {
      ...event,
      sourceSessionId: child,
      baseThroughSeq: mappedSeq(mapping, event.baseThroughSeq, '收据基准'),
      receipts: event.receipts.map((receipt) => ({
        ...receipt,
        targetSeq: mappedSeq(mapping, receipt.targetSeq, '工具正文收据'),
      })),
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
 * 转换不解释或改写插件 payload；当前只处理平台的展示物化协议与内联模型判定的替换边界。
 */
export function rebaseForkRecords(
  records: readonly StoredRecord<SessionEvent>[],
  childFirstSeq: number,
  identity?: { readonly parent: string; readonly child: string },
): readonly SessionEvent[] {
  assertCompletePresentation(records, '父会话前缀');
  const mapping = seqMappingOf(records, childFirstSeq);
  const events = records.map((record) =>
    rebaseEvent(record.value, mapping, identity?.parent, identity?.child, record.seq, records),
  );
  const childRecords = events.map((value, offset) => ({ seq: childFirstSeq + offset, value }));
  assertCompletePresentation(childRecords, '子会话种子');
  return events;
}
