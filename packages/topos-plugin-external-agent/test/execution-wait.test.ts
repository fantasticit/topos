import { afterEach, expect, it, vi } from 'vitest';
import { REVIEW_SETTLE_LIMIT_MS } from '@/execution-wait.js';
import { createExternalManager } from '@/task-manager.js';
import type { ExternalManagerOptions } from '@/task-types.js';
import type { DifferencePreview } from '@/workspace.js';
import { managerFixture } from '@test/manager-fixture.js';

/**
 * 执行体把终态写进任务文档之后，还要结算工作项、续排队列、跑 `afterInstruction`，
 * 这段收尾期间 `active` 仍持有该任务。界面此时已显示「已完成」，审阅入口不能把
 * 「正在收尾」当成「正在运行」拒绝——但真正在跑的任务仍须立即拒绝。
 */

const preview: DifferencePreview = {
  fingerprint: 'fingerprint',
  cleanTarget: true,
  files: [],
  patch: '',
  truncated: false,
};

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

/** 内存夹具只走微任务；一个 setImmediate 宏任务足以让审阅入口跑到要么拒绝、要么挂起。 */
async function drain(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function track<T>(promise: Promise<T>) {
  const state: { settled?: 'resolved' | 'rejected' } = {};
  promise.then(
    () => {
      state.settled = 'resolved';
    },
    () => {
      state.settled = 'rejected';
    },
  );
  return state;
}

function reviewFixture(
  overrides: (options: ExternalManagerOptions) => Partial<ExternalManagerOptions>,
) {
  const fixture = managerFixture();
  const diff = vi.fn(async () => preview);
  const options: ExternalManagerOptions = {
    ...fixture.options,
    workspace: {
      ...fixture.options.workspace,
      async prepare(_id, project) {
        return {
          project,
          cwd: project,
          git: {
            repository: '/repo',
            commonDir: '/repo/.git',
            worktree: '/tree',
            head: 'head',
            taskBranch: 'task',
            targetBranch: 'main',
            relativeProject: '',
            dirtySource: false,
          },
        };
      },
      diff,
    },
  };
  const manager = createExternalManager({ ...options, ...overrides(options) });
  fixture.connect(manager.executor);
  return { fixture, manager, diff };
}

afterEach(() => {
  vi.useRealTimers();
});

it('终态已落盘、执行仍在收尾时，审阅等待收尾结束后照常读取差异', async () => {
  const settling = gate();
  const { fixture, manager, diff } = reviewFixture(() => ({
    afterInstruction: () => settling.opened,
  }));
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(async () => (await manager.repository.get(task.id)).status).toBe('completed');
  expect(manager.isExecuting(task.id)).toBe(true);

  const pending = manager.diff(task.id, 'owner');
  const state = track(pending);
  await drain();
  expect(state.settled).toBeUndefined();
  expect(diff).not.toHaveBeenCalled();

  settling.open();
  await expect(pending).resolves.toEqual(preview);
  expect(diff).toHaveBeenCalledTimes(1);
  await manager.dispose();
});

it('真正运行中的任务，审阅立即拒绝而不等待执行结束', async () => {
  const running = gate();
  const { fixture, manager, diff } = reviewFixture((options) => {
    const run = async () => {
      await running.opened;
      return { status: 'completed' as const };
    };
    return {
      adapters: { ...options.adapters, codex: { run } },
    };
  });
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(async () => (await manager.repository.get(task.id)).status).toBe('running');

  const state = track(manager.diff(task.id, 'owner'));
  await drain();
  expect(state.settled).toBe('rejected');
  expect(diff).not.toHaveBeenCalled();

  running.open();
  await manager.wait(task.id, 'owner');
  await manager.dispose();
});

it('收尾超过等待上限时，审阅仍按原守卫拒绝', async () => {
  const settling = gate();
  const { fixture, manager, diff } = reviewFixture(() => ({
    afterInstruction: () => settling.opened,
  }));
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(async () => (await manager.repository.get(task.id)).status).toBe('completed');

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const state = track(manager.diff(task.id, 'owner'));
  await drain();
  expect(state.settled).toBeUndefined();
  await vi.advanceTimersByTimeAsync(REVIEW_SETTLE_LIMIT_MS - 1);
  await drain();
  expect(state.settled).toBeUndefined();
  await vi.advanceTimersByTimeAsync(2);
  await drain();
  expect(state.settled).toBe('rejected');
  expect(diff).not.toHaveBeenCalled();

  vi.useRealTimers();
  settling.open();
  await manager.dispose();
});

it('调用方中止时立即停止等待收尾，按中止原因拒绝，不空等满上限', async () => {
  const settling = gate();
  const { fixture, manager, diff } = reviewFixture(() => ({
    afterInstruction: () => settling.opened,
  }));
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(async () => (await manager.repository.get(task.id)).status).toBe('completed');

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const controller = new AbortController();
  const pending = manager.diff(task.id, 'owner', undefined, undefined, controller.signal);
  const state = track(pending);
  await drain();
  expect(state.settled).toBeUndefined();

  const reason = new Error('fixture-disconnect');
  controller.abort(reason);
  await drain();
  // 没有快进任何计时器：拒绝只能来自中止信号，而不是等待上限。
  await expect(pending).rejects.toBe(reason);
  expect(diff).not.toHaveBeenCalled();

  vi.useRealTimers();
  settling.open();
  await manager.dispose();
});

it('调用方信号在进入审阅之前就已中止时，不等收尾直接拒绝', async () => {
  const settling = gate();
  const { fixture, manager, diff } = reviewFixture(() => ({
    afterInstruction: () => settling.opened,
  }));
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(async () => (await manager.repository.get(task.id)).status).toBe('completed');

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const reason = new Error('fixture-gone');
  const pending = manager.merge(
    task.id,
    'owner',
    'fingerprint',
    undefined,
    undefined,
    AbortSignal.abort(reason),
  );
  const state = track(pending);
  await drain();
  // 未快进计时器：已中止的信号不得先挂一个等待上限的计时器再说。
  expect(state.settled).toBe('rejected');
  await expect(pending).rejects.toBe(reason);
  expect(diff).not.toHaveBeenCalled();

  vi.useRealTimers();
  settling.open();
  await manager.dispose();
});
