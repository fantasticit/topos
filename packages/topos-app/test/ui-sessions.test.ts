import { expect, it, vi } from 'vitest';
import { createUiSessions } from '@/ui-sessions.js';

function fixture() {
  let context = {
    workspaceId: 'w',
    sessionId: 's',
    phase: 'idle' as string,
    workspaces: [{ id: 'w', name: '工作区' }],
  };
  const create = vi.fn(async () => ({ workspaceId: 'w', sessionId: 'new' }));
  const adopted = vi.fn();
  const service = createUiSessions({ current: () => context, create, adopt: adopted });
  return {
    service,
    create,
    adopted,
    change: (patch: Partial<typeof context>) => {
      context = { ...context, ...patch };
    },
  };
}
it('已有空闲会话直接使用，运行中拒绝变更选择', async () => {
  const f = fixture();
  expect(await f.service.ensure()).toEqual({ workspaceId: 'w', sessionId: 's' });
  f.change({ phase: 'running' });
  await expect(f.service.ensure()).rejects.toThrow();
  expect(f.create).not.toHaveBeenCalled();
});
it('目录明确要求新任务时创建隔离会话，不复用运行中的会话', async () => {
  const f = fixture();
  f.change({ phase: 'running' });
  expect(await f.service.ensure({ fresh: true })).toEqual({ workspaceId: 'w', sessionId: 'new' });
  expect(f.adopted).toHaveBeenCalledOnce();
});
it('创建过程中用户切走，结果不抢回当前会话', async () => {
  const f = fixture();
  let done!: (value: { workspaceId: string; sessionId: string }) => void;
  f.create.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  const pending = f.service.ensure({ fresh: true });
  f.change({ sessionId: 'other' });
  done({ workspaceId: 'w', sessionId: 'new' });
  await expect(pending).rejects.toThrow();
  expect(f.adopted).not.toHaveBeenCalled();
});
it('并发准备同一空会话合并创建请求', async () => {
  const f = fixture();
  f.change({ sessionId: '' });
  await Promise.all([f.service.ensure(), f.service.ensure()]);
  expect(f.create).toHaveBeenCalledOnce();
});
