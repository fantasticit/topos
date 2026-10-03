import { describe, expect, it, vi } from 'vitest';

import { createExternalSessionPool } from '@/runtime-lifecycle.js';

interface Disposable {
  readonly dispose: ReturnType<typeof vi.fn>;
}

function disposable(): Disposable {
  return { dispose: vi.fn() };
}

describe('外部运行时会话池', () => {
  it('按工作区隔离同名会话，并复用同一工作区与会话', async () => {
    const workspaces = new Map([
      ['a', disposable()],
      ['b', disposable()],
    ]);
    const openWorkspace = vi.fn(async (id: string) => workspaces.get(id)!);
    const openSession = vi.fn(async () => disposable());
    const pool = createExternalSessionPool({ openWorkspace, openSession });

    const a = pool.open('a', 'same');
    expect(pool.open('a', 'same')).toBe(a);
    const b = pool.open('b', 'same');
    const other = pool.open('a', 'other');
    await Promise.all([a, b, other]);

    expect(openWorkspace).toHaveBeenCalledTimes(2);
    expect(openSession).toHaveBeenCalledTimes(3);
    await pool.close();
    expect((await a).dispose).toHaveBeenCalledOnce();
    expect((await b).dispose).toHaveBeenCalledOnce();
    expect((await other).dispose).toHaveBeenCalledOnce();
    expect(workspaces.get('a')!.dispose).not.toHaveBeenCalled();
    expect(workspaces.get('b')!.dispose).not.toHaveBeenCalled();
  });

  it('失败的工作区与会话允许重试，独立宿主持有的工作区随池关闭', async () => {
    const workspace = disposable();
    const session = disposable();
    const openWorkspace = vi
      .fn<(id: string) => Promise<Disposable>>()
      .mockRejectedValueOnce(new Error('WORKSPACE_FAILED'))
      .mockResolvedValue(workspace);
    const openSession = vi
      .fn<(value: Disposable, id: string) => Promise<Disposable>>()
      .mockRejectedValueOnce(new Error('SESSION_FAILED'))
      .mockResolvedValue(session);
    const pool = createExternalSessionPool({
      openWorkspace,
      openSession,
      disposeWorkspaces: true,
    });

    await expect(pool.open('a', 'one')).rejects.toThrow('WORKSPACE_FAILED');
    await expect(pool.open('a', 'one')).rejects.toThrow('SESSION_FAILED');
    await expect(pool.open('a', 'one')).resolves.toBe(session);

    expect(openWorkspace).toHaveBeenCalledTimes(2);
    expect(openSession).toHaveBeenCalledTimes(2);
    await pool.close();
    expect(session.dispose).toHaveBeenCalledOnce();
    expect(workspace.dispose).toHaveBeenCalledOnce();
  });
});
