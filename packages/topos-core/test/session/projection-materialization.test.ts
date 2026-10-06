import { describe, expect, it } from 'vitest';

import {
  MODEL_PROJECTION_RECEIPT_TYPE,
  UI_PRESENTATION_RECEIPT_TYPE,
  type ProjectionReceiptV1,
} from '@/protocol/projection-materialization';
import {
  ProjectionMaterializationError,
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
} from '@/session/projection-materialization';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

const target: ExtensionEvent = {
  type: 'extension',
  extType: 'fixture.legacy-message',
  payload: { text: 'recorded' },
  at: 10,
};

const COMPAT_DIGEST = `sha256:${'c'.repeat(64)}` as const;

function receipt(
  kind: 'model-projection' | 'ui-presentation',
  overrides: Readonly<Record<string, unknown>> = {},
): ExtensionEvent {
  const common = {
    version: 1,
    sessionId: 'session-1',
    targetSeq: 1,
    targetEventDigest: canonicalSessionEventDigest(target),
    projectorVersion: '1.0.0',
    compatDigest: COMPAT_DIGEST,
  } as const;
  const value: ProjectionReceiptV1 =
    kind === 'model-projection'
      ? {
          ...common,
          type: MODEL_PROJECTION_RECEIPT_TYPE,
          receiptKind: kind,
          projection: { version: 1, kind: 'none' },
        }
      : {
          ...common,
          type: UI_PRESENTATION_RECEIPT_TYPE,
          receiptKind: kind,
          presentation: { version: 1, kind: 'none' },
        };
  return { type: 'extension', extType: value.type, payload: { ...value, ...overrides } };
}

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

  it('同 identity 的完全相同 receipt 可幂等重复，任一 canonical byte 改变都冲突', () => {
    expect(
      inspectProjectionMaterialization(
        'session-1',
        records(target, receipt('model-projection'), receipt('model-projection')),
      ).receiptSeqs,
    ).toEqual(new Set([2, 3]));

    expect(
      errorCode(() =>
        inspectProjectionMaterialization(
          'session-1',
          records(
            target,
            receipt('model-projection'),
            receipt('model-projection', { projectorVersion: '2.0.0' }),
          ),
        ),
      ),
    ).toBe('PROJECTION_MATERIALIZATION_CONFLICT');
  });

  it('session、target seq、target digest 任一错配均 fail-closed', () => {
    for (const overrides of [
      { sessionId: 'other' },
      { targetSeq: 99 },
      { targetEventDigest: '0'.repeat(64) },
    ]) {
      expect(
        errorCode(() =>
          inspectProjectionMaterialization(
            'session-1',
            records(target, receipt('model-projection', overrides)),
          ),
        ),
      ).toBe('PROJECTION_MATERIALIZATION_CONFLICT');
    }
  });

  it('verified claim 缺任一类 receipt 是 pending，未知未声明事件不猜 owner', () => {
    expect(
      errorCode(() =>
        inspectProjectionMaterialization(
          'session-1',
          records(target, receipt('model-projection')),
          new Set([target.extType]),
        ),
      ),
    ).toBe('PROJECTION_PENDING');
    expect(() =>
      inspectProjectionMaterialization('session-1', records(target), new Set()),
    ).not.toThrow();
  });
});
