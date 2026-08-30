import { describe, expect, it, vi } from 'vitest';
import { rollbackStalled } from '@/stalled';
import type { WorkItem, WorkStore } from '@/types';

function item(params: Readonly<Record<string, unknown>>): WorkItem {
  return {
    id: 'task',
    title: '任务',
    status: 'in_progress',
    scope: 'session',
    assignee: { kind: 'extension', extKind: 'fixture.worker', params },
    origin: { kind: 'model' },
  };
}

describe('派发回滚不解释插件信封但保留完整身份', () => {
  it('对象键序不改变归属，数组与嵌套参数的差异仍阻止回滚', async () => {
    const dispatched = item({ a: 1, b: { sequence: [1, 2], extra: null } });
    const apply = vi.fn<WorkStore['apply']>(async () => ({ ok: true, items: [], changed: [] }));
    const input = { dispatched, inFlight: () => [], reason: '启动失败' };
    const equivalent = item({ b: { extra: null, sequence: [1, 2] }, a: 1 });
    expect(
      await rollbackStalled({ ...input, store: { load: async () => [equivalent], apply } }),
    ).toEqual({ kind: 'rolled-back' });
    for (const changed of [
      item({ a: 1 }),
      item({ a: 1, b: { sequence: [2, 1], extra: null } }),
      item({ a: 1, b: { sequence: { 0: 1, 1: 2 }, extra: null } }),
      item({ a: 1, b: null }),
    ]) {
      expect(
        await rollbackStalled({ ...input, store: { load: async () => [changed], apply } }),
      ).toEqual({ kind: 'kept', why: 'changed' });
    }
    expect(apply).toHaveBeenCalledTimes(1);
  });
  it.each([new Error('读盘失败'), '非Error失败'])(
    '存储异常作为失败诊断交还而非虚报已回滚',
    async (error) => {
      const result = await rollbackStalled({
        dispatched: item({}),
        inFlight: () => [],
        reason: '启动失败',
        store: {
          load: async () => {
            throw error;
          },
          apply: vi.fn(),
        },
      });
      expect(result).toEqual({
        kind: 'failed',
        message: error instanceof Error ? error.message : error,
      });
    },
  );
});
