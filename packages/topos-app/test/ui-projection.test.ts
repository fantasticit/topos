import { afterEach, describe, expect, it } from 'vitest';

import { appUiExtensions } from '@/ui-extensions.js';
import { applyUiProjection } from '@/ui-projection.js';
import { emptyTranscript } from '@/transcript-model.js';

afterEach(() => appUiExtensions.disposeOwner('fixture'));

describe('受限的插件转录投影', () => {
  it('投影返回的领域数据不与插件共享引用，无限优先级原子拒绝', () => {
    const payload = { count: 1 };
    let priority = 0;
    appUiExtensions.register('fixture', 'transcript.row', {
      id: 'fixture:event',
      key: 'fixture.event',
      mount: () => undefined,
      project: () => [
        {
          op: 'upsert',
          row: {
            id: 'fixture:row',
            kind: 'extension',
            text: '',
            payload,
            displayIdentity: { namespace: 'record', key: 'one', priority },
          },
        },
      ],
    });
    const first = applyUiProjection(emptyTranscript(), 1, new Set(), { type: 'fixture.event' });
    payload.count = 2;
    expect(first?.rows[0]?.extensionData).toEqual({ count: 1 });
    priority = Infinity;
    expect(applyUiProjection(first!, 2, new Set(), { type: 'fixture.event' })).toBeUndefined();
  });
  it('投影只能读取自己已有的不可变快照，不能修改宿主payload', () => {
    const state = {
      ...emptyTranscript(),
      rows: [
        {
          id: 'fixture:old',
          kind: 'extension' as const,
          seq: 1,
          frozen: true,
          text: 'old',
          extensionOwner: 'fixture',
          extensionKey: 'fixture.event',
          extensionData: { count: 1 },
        },
        {
          id: 'other:hidden',
          kind: 'extension' as const,
          seq: 1,
          frozen: true,
          text: 'secret',
          extensionOwner: 'other',
        },
      ],
    };
    let names: string[] = [];
    let immutable = false;
    appUiExtensions.register('fixture', 'transcript.row', {
      id: 'fixture:event',
      key: 'fixture.event',
      mount: () => undefined,
      project(_event, context) {
        names = context.ownedRows.map((row) => row.id);
        immutable = Object.isFrozen(context.ownedRows[0]?.payload);
        return [];
      },
    });
    applyUiProjection(state, 2, new Set(), { type: 'fixture.event' });
    expect(names).toEqual(['fixture:old']);
    expect(immutable).toBe(true);
    expect(state.rows[0]?.extensionData).toEqual({ count: 1 });
  });
  it('扩展数据保持插件所有权，渲染键由宿主绑定而非payload伪造', () => {
    appUiExtensions.register('fixture', 'transcript.row', {
      id: 'fixture:event',
      key: 'fixture.event',
      mount: () => undefined,
      project: () => [
        {
          op: 'upsert',
          row: {
            id: 'fixture:row',
            kind: 'extension',
            text: 'fallback',
            payload: { id: 'resource', nested: { state: 'ready' } },
            placement: 'turnTail',
          },
        },
      ],
    });
    const result = applyUiProjection(
      emptyTranscript(),
      4,
      new Set(),
      { type: 'fixture.event' },
      'r1',
    );
    expect(result?.rows[0]).toMatchObject({
      kind: 'extension',
      extensionOwner: 'fixture',
      extensionKey: 'fixture.event',
      extensionData: { id: 'resource', nested: { state: 'ready' } },
      extensionPlacement: 'turnTail',
      seq: 4,
      runId: 'r1',
      text: 'fallback',
    });
  });

  it('insert/upsert/remove只能操作owner自有行', () => {
    let step = 0;
    appUiExtensions.register('fixture', 'transcript.row', {
      id: 'fixture:event',
      key: 'fixture.event',
      mount: () => undefined,
      project: () => {
        step += 1;
        if (step === 3) {
          return [{ op: 'remove', id: 'fixture:row' }];
        }
        return [
          {
            op: step === 1 ? 'insert' : 'upsert',
            row: { id: 'fixture:row', kind: 'notice', text: String(step) },
          },
        ];
      },
    });
    const event = { type: 'fixture.event' };
    const first = applyUiProjection(emptyTranscript(), 1, new Set(), event, 'r1');
    expect(first?.rows[0]).toMatchObject({ id: 'fixture:row', text: '1', runId: 'r1' });
    const second = applyUiProjection(first!, 2, new Set(), event, 'r1');
    expect(second?.rows).toHaveLength(1);
    expect(second?.rows[0]?.text).toBe('2');
    expect(applyUiProjection(second!, 3, new Set(), event, 'r1')?.rows).toEqual([]);
  });

  it('跨owner修改和投影异常都降级，不破坏已有转录', () => {
    appUiExtensions.register('fixture', 'transcript.row', {
      id: 'fixture:event',
      key: 'fixture.event',
      mount: () => undefined,
      project: () => [{ op: 'remove', id: 'other:row' }],
    });
    expect(
      applyUiProjection(emptyTranscript(), 1, new Set(), { type: 'fixture.event' }),
    ).toBeUndefined();
  });
});
