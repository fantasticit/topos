import { describe, expect, it, vi } from 'vitest';

import { createExternalMemberTaskRunner, type DispatchExternalTask } from '@/index.js';

const REPORT = '已按要求清理工作树，HEAD 仍是 e7439890。';

function managerOf(overrides: Record<string, unknown> = {}) {
  const dispatch = vi.fn(async (_task: DispatchExternalTask) => ({ id: 'task-1' }));
  const cancel = vi.fn(async () => ({}));
  const manager = {
    dispatch,
    wait: vi.fn(async () => ({
      id: 'task-1',
      status: 'completed',
      result: { locator: 'blob-1', bytes: REPORT.length },
    })),
    cancel,
    options: { journal: { text: vi.fn(async () => REPORT) } },
    ...overrides,
  };
  return { manager, dispatch, cancel };
}

const request = {
  profile: {
    id: 'a',
    name: 'Claude Code',
    provider: 'claude' as const,
    command: '/opt/bin/claude',
    enabled: true as const,
  },
  text: '完成任务',
  project: '/ws',
  access: { level: 'workspace-write' as const },
  delivery: 'conversation' as const,
  member: '清理工',
};

describe('外部 Agent 成员任务执行器', () => {
  it('从任务结果读取结论并标明成员来源', async () => {
    const { manager, dispatch } = managerOf();
    const run = createExternalMemberTaskRunner(manager as never)('owner', 'ws');

    const outcome = await run({
      ...request,
      correlationKey: 'w-1',
      signal: new AbortController().signal,
    });

    expect(outcome).toMatchObject({ status: 'completed', text: REPORT });
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({
      origin: 'member',
      member: '清理工',
      correlationKey: 'w-1',
    });
  });

  it('没有结果时返回空结论与原始错误', async () => {
    const { manager } = managerOf({
      wait: vi.fn(async () => ({ id: 'task-1', status: 'failed', error: '端点拒绝了请求' })),
    });
    const run = createExternalMemberTaskRunner(manager as never)('owner', 'ws');

    await expect(run({ ...request, signal: new AbortController().signal })).resolves.toMatchObject({
      status: 'failed',
      text: '',
      error: '端点拒绝了请求',
    });
  });

  it('中止信号会取消真实任务，而不只是停止等待', async () => {
    const { manager, cancel } = managerOf({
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
    });
    const controller = new AbortController();
    const run = createExternalMemberTaskRunner(manager as never)('owner', 'ws');

    const done = run({ ...request, signal: controller.signal });
    controller.abort();
    await done;

    expect(cancel).toHaveBeenCalledWith('task-1', 'owner');
  });

  it('正常收场不取消任务', async () => {
    const { manager, cancel } = managerOf();
    const run = createExternalMemberTaskRunner(manager as never)('owner', 'ws');

    await run({ ...request, signal: new AbortController().signal });

    expect(cancel).not.toHaveBeenCalled();
  });

  it('取消时任务已经收场也不覆盖最终状态', async () => {
    const { manager } = managerOf({
      cancel: vi.fn(async () => {
        throw new Error('任务已结束');
      }),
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
    });
    const controller = new AbortController();
    const run = createExternalMemberTaskRunner(manager as never)('owner', 'ws');

    const done = run({ ...request, signal: controller.signal });
    controller.abort();

    await expect(done).resolves.toMatchObject({ status: 'cancelled' });
  });
});
