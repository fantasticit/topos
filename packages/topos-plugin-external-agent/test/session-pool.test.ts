import { describe, expect, it, vi } from 'vitest';

import { createExternalSessionPool } from '@/runtime-lifecycle.js';

interface Disposable {
  readonly dispose: ReturnType<typeof vi.fn>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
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

  it('会话与工作区作用域只释放自己持有的缓存', async () => {
    const workspaces = new Map([
      ['a', disposable()],
      ['b', disposable()],
    ]);
    const sessions = new Map<string, Disposable>();
    const pool = createExternalSessionPool({
      openWorkspace: async (id) => workspaces.get(id)!,
      openSession: async (_workspace, id) => {
        const session = disposable();
        sessions.set(id, session);
        return session;
      },
    });

    const a1 = await pool.open('a', 'one');
    const a2 = await pool.open('a', 'two');
    const b1 = await pool.open('b', 'one');
    await pool.closeSession('a', 'one');
    expect(a1.dispose).toHaveBeenCalledOnce();
    expect(a2.dispose).not.toHaveBeenCalled();
    expect(b1.dispose).not.toHaveBeenCalled();
    await expect(pool.open('a', 'one')).rejects.toThrow('会话作用域已关闭');

    await pool.closeWorkspace('a');
    expect(a2.dispose).toHaveBeenCalledOnce();
    expect(b1.dispose).not.toHaveBeenCalled();
    expect(workspaces.get('a')!.dispose).not.toHaveBeenCalled();
    await expect(pool.open('a', 'new')).rejects.toThrow('工作区作用域已关闭');
    await pool.close();
  });

  it('工作区关闭先立墓碑，并等待已经登记的并发 open 回滚', async () => {
    const workspace = disposable();
    const session = disposable();
    const entered = deferred<void>();
    const opened = deferred<Disposable>();
    const pool = createExternalSessionPool({
      openWorkspace: async () => workspace,
      openSession: async () => {
        entered.resolve(undefined);
        return opened.promise;
      },
    });

    const opening = pool.open('a', 'one');
    await entered.promise;
    const closing = pool.closeWorkspace('a');
    await expect(pool.open('a', 'late')).rejects.toThrow('工作区作用域已关闭');
    opened.resolve(session);

    await expect(opening).rejects.toThrow('工作区作用域已关闭');
    await expect(closing).resolves.toBeUndefined();
    expect(session.dispose).toHaveBeenCalledOnce();
  });

  it('tombstone 只属于当前 generation，新 runtime 可重新打开同一 key', async () => {
    const workspace = disposable();
    const firstSession = disposable();
    const first = createExternalSessionPool({
      openWorkspace: async () => workspace,
      openSession: async () => firstSession,
    });
    await first.open('a', 'same');
    await first.closeSession('a', 'same');
    await expect(first.open('a', 'same')).rejects.toThrow('会话作用域已关闭');

    const nextSession = disposable();
    const next = createExternalSessionPool({
      openWorkspace: async () => workspace,
      openSession: async () => nextSession,
    });
    await expect(next.open('a', 'same')).resolves.toBe(nextSession);
    await next.close();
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
    await expect(pool.open('a', 'after-close')).rejects.toThrow('已关闭');
  });
});
