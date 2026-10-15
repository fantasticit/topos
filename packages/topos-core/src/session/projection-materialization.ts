import {
  modelProjectionOf,
  uiPresentationOf,
  type ModelProjectionV1,
  type UiPresentationV1,
} from '../protocol/projection-materialization.js';
import type { StoredRecord } from '../store/types.js';

import { digestOf } from './provenance.js';
import type { SessionEvent } from './types.js';

export type ProjectionMaterializationErrorCode = 'PROJECTION_MATERIALIZATION_CONFLICT';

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
}

/** 所有 target 身份共用这一份摘要算法；事件发生时刻不属于事实身份。 */
export function canonicalSessionEventDigest(event: SessionEvent): string {
  const withoutAt = Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'at'));
  return digestOf(withoutAt);
}

function conflict(message: string): never {
  throw new ProjectionMaterializationError('PROJECTION_MATERIALIZATION_CONFLICT', message);
}

interface MutableIndex {
  readonly modelByTarget: Map<number, ModelProjectionV1>;
  readonly uiByTarget: Map<number, UiPresentationV1>;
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

/**
 * 只从日志字节建立索引：扩展事件写入时内联封存的模型与展示判定是唯一来源。
 * v1 的历史投影回执随协议断代删除（design §23.3），这里不再认任何回执事件。
 */
export function inspectProjectionMaterialization(
  records: readonly StoredRecord<SessionEvent>[],
): ProjectionMaterializationIndex {
  const index: MutableIndex = { modelByTarget: new Map(), uiByTarget: new Map() };
  indexInline(records, index);
  return index;
}
