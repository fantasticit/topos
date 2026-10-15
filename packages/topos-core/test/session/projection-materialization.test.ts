import { describe, expect, it } from 'vitest';

import {
  ProjectionMaterializationError,
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
} from '@/session/projection-materialization';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

const target: ExtensionEvent = {
  type: 'extension',
  extType: 'fixture.message',
  payload: { text: 'recorded' },
  at: 10,
};

function records(...events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, index) => ({ seq: index + 1, value }));
}

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ProjectionMaterializationError ? error.code : undefined;
  }
}

describe('持久投影索引', () => {
  it('canonical target digest 忽略 at，但保留其余事实字段', () => {
    expect(canonicalSessionEventDigest({ ...target, at: 999 })).toBe(
      canonicalSessionEventDigest(target),
    );
    expect(canonicalSessionEventDigest({ ...target, durationMs: 1 })).not.toBe(
      canonicalSessionEventDigest(target),
    );
  });

  it('扩展事件内联封存的模型与展示判定按自身序号建索引', () => {
    const inline: ExtensionEvent = {
      ...target,
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'none' },
    };

    const index = inspectProjectionMaterialization(records(target, inline));

    expect([...index.modelByTarget.keys()]).toEqual([2]);
    expect([...index.uiByTarget.keys()]).toEqual([2]);
  });

  it('内联判定结构无效即 fail-closed，不退回在线投影器', () => {
    const malformed = { ...target, modelProjection: { version: 1, kind: 'future' } };

    expect(
      errorCode(() => inspectProjectionMaterialization(records(malformed as ExtensionEvent))),
    ).toBe('PROJECTION_MATERIALIZATION_CONFLICT');
  });

  /** v1 的历史投影回执随协议断代删除：同名扩展事件只是普通事实，不再被解释成判定。 */
  it('v1 投影回执的事件名不再有特殊含义', () => {
    const formerReceipt: ExtensionEvent = {
      type: 'extension',
      extType: 'topos.projection.model-materialized',
      payload: { targetSeq: 1, projection: { version: 1, kind: 'none' } },
    };

    const index = inspectProjectionMaterialization(records(target, formerReceipt));

    expect(index.modelByTarget.size).toBe(0);
    expect(index).not.toHaveProperty('receiptSeqs');
  });
});
