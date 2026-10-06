import { describe, expect, it } from 'vitest';

import {
  MODEL_PROJECTION_RECEIPT_TYPE,
  UI_PRESENTATION_RECEIPT_TYPE,
  modelProjectionOf,
  projectionReceiptOf,
  uiPresentationOf,
} from '@/protocol/projection-materialization';

describe('持久投影协议', () => {
  it('闭合解析四种模型操作与明确 none，并忽略同主版本的未知次要字段', () => {
    const operations = [
      { kind: 'system', content: [{ kind: 'text', text: 'system' }] },
      { kind: 'message', role: 'assistant', content: [{ kind: 'text', text: 'answer' }] },
      {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: 2,
        audience: { runId: 'run-1' },
        content: [{ kind: 'text', text: 'summary' }],
      },
      { kind: 'slot', slot: 'context', role: 'user', content: [] },
    ] as const;

    expect(
      operations.map((operation) =>
        modelProjectionOf({ version: 1, kind: 'operation', operation, futureMinor: true }),
      ),
    ).toEqual(operations.map((operation) => ({ version: 1, kind: 'operation', operation })));
    expect(modelProjectionOf({ version: 1, kind: 'none' })).toEqual({ version: 1, kind: 'none' });
    expect(modelProjectionOf({ version: 2, kind: 'none' })).toBeUndefined();
    expect(modelProjectionOf({ version: 1, kind: 'future' })).toBeUndefined();
  });

  it('复用既有 descriptor，并闭合解析 surface-instance 与 none', () => {
    const descriptor = { title: '记录', blocks: [{ kind: 'text', text: '正文' }] } as const;
    const surface = {
      version: 1,
      kind: 'surface-instance',
      surfaceId: 'fixture.surface',
      schemaVersion: 3,
      payloadRef: { kind: 'inline', digest: 'a'.repeat(64) },
      fallback: descriptor,
    } as const;

    expect(uiPresentationOf({ version: 1, kind: 'descriptor', descriptor })).toEqual({
      version: 1,
      kind: 'descriptor',
      descriptor,
    });
    expect(uiPresentationOf(surface)).toEqual(surface);
    expect(uiPresentationOf({ ...surface, schemaVersion: 0 })).toBeUndefined();
    expect(uiPresentationOf({ version: 1, kind: 'none' })).toEqual({ version: 1, kind: 'none' });
    expect(
      uiPresentationOf({ ...surface, payloadRef: { kind: 'path', path: '/tmp/x' } }),
    ).toBeUndefined();
    expect(
      uiPresentationOf({
        version: 1,
        kind: 'descriptor',
        descriptor: { title: '畸形', blocks: [{ kind: 'script', source: 'run()' }] },
      }),
    ).toBeUndefined();
    expect(
      uiPresentationOf({
        version: 1,
        kind: 'descriptor',
        descriptor: { title: '未知字段', executable: true },
      }),
    ).toBeUndefined();
  });

  it('两类 receipt 使用同一身份字段，且拒绝原型链伪造', () => {
    const identity = {
      version: 1,
      sessionId: 'session-1',
      targetSeq: 4,
      targetEventDigest: 'e'.repeat(64),
      projectorVersion: '1.0.0',
      compatDigest: `sha256:${'c'.repeat(64)}`,
    } as const;
    expect(
      projectionReceiptOf({
        ...identity,
        type: MODEL_PROJECTION_RECEIPT_TYPE,
        receiptKind: 'model-projection',
        projection: { version: 1, kind: 'none' },
      })?.receiptKind,
    ).toBe('model-projection');
    expect(
      projectionReceiptOf({
        ...identity,
        type: UI_PRESENTATION_RECEIPT_TYPE,
        receiptKind: 'ui-presentation',
        presentation: { version: 1, kind: 'none' },
      })?.receiptKind,
    ).toBe('ui-presentation');
    expect(
      projectionReceiptOf({
        ...identity,
        compatDigest: 'c'.repeat(64),
        type: MODEL_PROJECTION_RECEIPT_TYPE,
        receiptKind: 'model-projection',
        projection: { version: 1, kind: 'none' },
      }),
    ).toBeUndefined();
    expect(
      projectionReceiptOf(Object.create({ ...identity, type: MODEL_PROJECTION_RECEIPT_TYPE })),
    ).toBeUndefined();
  });
});
