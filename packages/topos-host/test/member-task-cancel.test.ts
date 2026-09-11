/**
 * **D5：中止两条路合成一条。**
 *
 * 团队那边掐成员走的是会话级名册的信号（`ticket.signal`），外部任务那边掐进程走的是
 * `manager.cancel`。合流之后如果只把信号传给 `wait`，中止只会让**等待**返回——
 * 外部那个进程还在用户机器上跑着，改着文件、烧着配额，而团队看板上那一位已经显示
 * "已停止"。进程的主人只有一个，掐它的也只能有一个入口。
 */
import { describe, expect, it, vi } from 'vitest';

import { memberTaskRunnerOf } from '@/external-agent-runtime.js';

function managerOf(overrides: Record<string, unknown> = {}) {
  const cancel = vi.fn(async () => ({}));
  const manager = {
    dispatch: vi.fn(async () => ({ id: 'task-1' })),
    wait: vi.fn(async (_id: string, _owner: string, signal?: AbortSignal) => {
      await new Promise<void>((resolve) => {
        if (signal?.aborted === true) {
          resolve();
          return;
        }
        signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      return { status: 'cancelled' };
    }),
    inbox: vi.fn(async () => []),
    cancel,
    ...overrides,
  };
  return { manager, cancel };
}

const request = {
  profile: {
    id: 'a',
    name: 'Claude Code',
    provider: 'claude' as const,
    command: '/opt/bin/claude',
    enabled: true as const,
  },
  text: '干活',
  project: '/ws',
  access: { level: 'workspace-write' as const },
  delivery: 'conversation' as const,
  member: '清理工',
};

describe('成员中止', () => {
  it('名册信号一到就去掐外部任务，不只是停止等待', async () => {
    const { manager, cancel } = managerOf();
    const controller = new AbortController();
    const run = memberTaskRunnerOf(manager as never)('owner', 'ws');

    const done = run({ ...request, signal: controller.signal });
    controller.abort();
    await done;

    expect(cancel).toHaveBeenCalledWith('task-1', 'owner');
  });

  /** 没有人叫停时不该去掐：那会把一次正常收场记成一次取消。 */
  it('正常收场不掐', async () => {
    const { manager, cancel } = managerOf({
      wait: vi.fn(async () => ({ status: 'completed' })),
    });
    const run = memberTaskRunnerOf(manager as never)('owner', 'ws');

    await run({ ...request, signal: new AbortController().signal });

    expect(cancel).not.toHaveBeenCalled();
  });

  /*
   * **掐不动也不许把这一轮拖下水**：任务可能已经自己收场了，那时 `cancel` 会抛
   * "任务不存在或已结束"。成员那一侧要的是"停下来"，而它已经停了。
   */
  it('掐的时候任务已经没了，照样正常收场', async () => {
    const { manager } = managerOf({
      cancel: vi.fn(async () => {
        throw new Error('任务已结束');
      }),
    });
    const controller = new AbortController();
    const run = memberTaskRunnerOf(manager as never)('owner', 'ws');

    const done = run({ ...request, signal: controller.signal });
    controller.abort();

    await expect(done).resolves.toMatchObject({ status: 'cancelled' });
  });
});
