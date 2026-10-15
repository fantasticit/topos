import { describe, expect, it, vi } from 'vitest';

import type { SessionEvent } from '@core/session/types';
import type { EventStore } from '@core/store/types';

import { failingOn } from './compaction-support.js';

function storeWithoutOptionalCapabilities(): EventStore<SessionEvent> {
  return {
    append: vi.fn(async () => ({ from: 1, to: 1 })),
    async *read() {},
    segments: vi.fn(async () => []),
    lastSeq: vi.fn(async () => 0),
  };
}

describe('压缩故障存储包装器', () => {
  it('底层未实现的可选能力不会被包装器伪装成已实现', () => {
    const wrapped = failingOn(() => false)(storeWithoutOptionalCapabilities());

    expect('appendIfTail' in wrapped).toBe(false);
    expect('withStreamPublicationLease' in wrapped).toBe(false);
    expect('drop' in wrapped).toBe(false);
  });

  it('逐项原样转发底层可选能力的参数、返回值与任务执行次数', async () => {
    const appendResult = { from: 8, to: 9 };
    const leaseResult = { token: 'lease-result' };
    const appendIfTail = vi.fn(async () => appendResult);
    const drop = vi.fn(async () => undefined);
    const leaseCalls: { readonly stream: string; readonly task: () => Promise<unknown> }[] = [];
    const withStreamPublicationLease = async <R>(
      stream: string,
      task: () => Promise<R>,
    ): Promise<R> => {
      leaseCalls.push({ stream, task });
      return await task();
    };
    const inner: EventStore<SessionEvent> = {
      ...storeWithoutOptionalCapabilities(),
      appendIfTail,
      withStreamPublicationLease,
      drop,
    };
    const wrapped = failingOn(() => false)(inner);
    const records: readonly SessionEvent[] = [
      { type: 'session.started', sessionId: 'session', cwd: '/workspace' },
    ];
    const task = vi.fn(async () => leaseResult);

    const appended = await wrapped.appendIfTail?.('stream', 7, records);
    const leased = await wrapped.withStreamPublicationLease?.('stream', task);
    await wrapped.drop?.('stream');

    expect(appendIfTail).toHaveBeenCalledWith('stream', 7, records);
    expect(appended).toBe(appendResult);
    expect(leaseCalls).toEqual([{ stream: 'stream', task }]);
    expect(task).toHaveBeenCalledOnce();
    expect(leased).toBe(leaseResult);
    expect(drop).toHaveBeenCalledWith('stream');
  });
});
