import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createLocalEventStore } from '@core/store/local/event-store';
import { applyWorkOperation, createWorkStore } from '@topos/plugin-work';
import { createSubagentRegistry, type SubagentLaunchOutcome } from '@/registry';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('中断宽限期结束时，已开始的终态写入和报告必须完成后才返回', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-interrupt-settle-'));
  const events = createLocalEventStore({ root });
  const store = createWorkStore({
    session: { sessionId: 's', streamId: 'session', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const entered = deferred<void>();
  const release = deferred<void>();
  const done = deferred<SubagentLaunchOutcome>();
  const registry = createSubagentRegistry({
    store,
    lifecycleId: 'life',
    interruptGraceMs: 10,
    launch: () => ({
      done: done.promise,
      abort: () => done.resolve({ ok: false, reason: '用户中断' }),
    }),
    onSettled: async () => {
      entered.resolve();
      await release.promise;
    },
  });
  let interrupted: Promise<boolean> | undefined;
  try {
    await registry.start({ id: 'child', expert: 'expert', task: 'task' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let returned = false;
    interrupted = registry.interrupt('child', 'user').then((result) => {
      returned = true;
      return result;
    });
    await entered.promise;
    await vi.advanceTimersByTimeAsync(11);
    expect(returned).toBe(false);
    release.resolve();
    expect(await interrupted).toBe(true);
    expect(registry.list()).toEqual([]);
  } finally {
    release.resolve();
    await interrupted;
    await registry.waitFor();
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  }
});

it('后台结算失败不会留下无人处理的拒绝，中断调用仍收到原始错误', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-settle-rejection-'));
  const events = createLocalEventStore({ root });
  const store = createWorkStore({
    session: { sessionId: 's', streamId: 'session', store: events },
    workspaceStore: events,
    applyOperation: applyWorkOperation,
  });
  const error = new Error('报告写入失败');
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  const handles: Array<ReturnType<typeof deferred<SubagentLaunchOutcome>>> = [];
  const registry = createSubagentRegistry({
    store,
    lifecycleId: 'life',
    launch: () => {
      const done = deferred<SubagentLaunchOutcome>();
      handles.push(done);
      return { done: done.promise, abort: () => done.resolve({ ok: false, reason: '用户中断' }) };
    },
    onSettled: () => {
      throw error;
    },
  });
  try {
    await registry.start({ id: 'first', expert: 'expert', task: 'task' });
    handles[0]!.resolve({ ok: true, summary: '完成' });
    await registry.waitFor();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(unhandled).not.toHaveBeenCalled();
    await registry.start({ id: 'second', expert: 'expert', task: 'task' });
    await expect(registry.interrupt('second', 'user')).rejects.toBe(error);
    expect(registry.list()).toEqual([]);
  } finally {
    process.off('unhandledRejection', unhandled);
    await rm(root, { recursive: true, force: true });
  }
});
