import { describe, expect, it } from 'vitest';

import { modelProjectionOf, uiPresentationOf } from '@/protocol/projection-materialization';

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
});

describe('封存描述符的键控与吸收字段（G2 / U6）', () => {
  const sealed = (descriptor: Record<string, unknown>) =>
    uiPresentationOf({ version: 1, kind: 'descriptor', descriptor });

  it('合法的 key、absorbsToolCallId 原样封存', () => {
    const descriptor = {
      title: '合成卡片',
      key: 'board-1',
      absorbsToolCallId: 'call-1',
    };

    expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
  });

  it.each([
    ['key 不是字符串', { key: 3 }],
    ['key 为空', { key: '' }],
    ['absorbsToolCallId 为空', { absorbsToolCallId: '' }],
    ['含未开放的 activity', { activity: { kindLabel: '合成' } }],
    [
      '条目带未开放的 mark',
      { blocks: [{ kind: 'items', items: [{ label: '一', mark: 'done' }] }] },
    ],
  ])('非法字段（%s）整份描述符拒收', (_label, extra) => {
    expect(sealed({ title: '合成卡片', ...extra })).toBeUndefined();
  });
});
