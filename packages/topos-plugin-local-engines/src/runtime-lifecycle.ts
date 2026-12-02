import { sessionCacheKey } from './scope.js';

/** 并发读取共用恢复过程；失败后的下一次访问允许重试，不重放执行。 */
export function createExternalRecovery(recover: () => Promise<void>) {
  let attempt: Promise<void> | undefined;
  let closing = false;
  const ensure = (): Promise<void> => {
    if (closing) {
      return Promise.reject(new Error('外部运行器已关闭。'));
    }
    if (!attempt) {
      const current = Promise.resolve().then(recover);
      attempt = current;
      void current.catch(() => {
        if (attempt === current) {
          attempt = undefined;
        }
      });
    }
    return attempt;
  };
  void ensure().catch(() => undefined);
  return {
    get ready() {
      return ensure();
    },
    async close() {
      closing = true;
      await attempt;
    },
  };
}

/** 各级资源按顺序清理；前面的失败不能跳过进程树及后续作用域释放。 */
export async function cleanupExternalResources(
  actions: readonly (() => unknown | Promise<unknown>)[],
): Promise<void> {
  const failures: unknown[] = [];
  for (const action of actions) {
    try {
      await action();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, '外部运行器清理未全部完成。');
  }
}

/** 无先后依赖的收尾并发启动，避免一个挂起动作阻止其余资源开始结算。 */
export async function cleanupExternalResourcesConcurrently(
  actions: readonly (() => unknown | Promise<unknown>)[],
): Promise<void> {
  const settled = await Promise.allSettled(actions.map((action) => Promise.resolve().then(action)));
  const failures = settled.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : [],
  );
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, '外部运行器并发清理未全部完成。');
  }
}

export async function disposeExternalPool<T extends { dispose(): void }>(
  pool: Map<string, Promise<T>>,
): Promise<void> {
  try {
    await cleanupExternalResources(
      [...pool.values()].map((resource) => async () => (await resource).dispose()),
    );
  } finally {
    pool.clear();
  }
}

export interface ExternalSessionPoolOptions<
  TWorkspace extends { dispose(): void },
  TSession extends { dispose(): void },
> {
  readonly openWorkspace: (workspaceId: string) => Promise<TWorkspace>;
  readonly openSession: (workspace: TWorkspace, sessionId: string) => TSession | Promise<TSession>;
  /** 独立宿主由本池打开工作区；桌面宿主的工作区则由宿主生命周期持有。 */
  readonly disposeWorkspaces?: boolean;
}

/** 外部任务的工作区/会话缓存；失败项会剔除，后续调用可以重新打开。 */
export function createExternalSessionPool<
  TWorkspace extends { dispose(): void },
  TSession extends { dispose(): void },
>(options: ExternalSessionPoolOptions<TWorkspace, TSession>) {
  const sessions = new Map<string, Promise<TSession>>();
  const workspaces = new Map<string, Promise<TWorkspace>>();
  const sessionKeysByWorkspace = new Map<string, Set<string>>();
  const closedSessions = new Set<string>();
  const closedWorkspaces = new Set<string>();
  let closing: Promise<void> | undefined;
  const open = (workspaceId: string, sessionId: string): Promise<TSession> => {
    const key = sessionCacheKey(workspaceId, sessionId);
    const unavailable = unavailableReason(
      closing !== undefined,
      closedWorkspaces.has(workspaceId),
      closedSessions.has(key),
    );
    if (unavailable !== undefined) {
      return Promise.reject(new ExternalScopeClosedError(unavailable));
    }
    let keys = sessionKeysByWorkspace.get(workspaceId);
    if (keys === undefined) {
      keys = new Set();
      sessionKeysByWorkspace.set(workspaceId, keys);
    }
    keys.add(key);
    return cached(sessions, key, async () => {
      const workspace = await cached(workspaces, workspaceId, () =>
        options.openWorkspace(workspaceId),
      );
      assertScopeOpen(
        closing !== undefined,
        closedWorkspaces.has(workspaceId),
        closedSessions.has(key),
      );
      const session = await options.openSession(workspace, sessionId);
      try {
        assertScopeOpen(
          closing !== undefined,
          closedWorkspaces.has(workspaceId),
          closedSessions.has(key),
        );
        return session;
      } catch (error) {
        session.dispose();
        throw error;
      }
    });
  };
  const closeSession = async (workspaceId: string, sessionId: string): Promise<void> => {
    const key = sessionCacheKey(workspaceId, sessionId);
    closedSessions.add(key);
    sessionKeysByWorkspace.get(workspaceId)?.delete(key);
    const session = sessions.get(key);
    sessions.delete(key);
    if (session !== undefined) {
      await disposePendingSession(session);
    }
  };
  const closeWorkspace = async (workspaceId: string): Promise<void> => {
    closedWorkspaces.add(workspaceId);
    const keys = [...(sessionKeysByWorkspace.get(workspaceId) ?? [])];
    sessionKeysByWorkspace.delete(workspaceId);
    await cleanupExternalResources(
      keys.map((key) => async () => {
        const session = sessions.get(key);
        sessions.delete(key);
        if (session !== undefined) {
          await disposePendingSession(session);
        }
      }),
    );
    const workspace = workspaces.get(workspaceId);
    workspaces.delete(workspaceId);
    if (options.disposeWorkspaces === true && workspace !== undefined) {
      (await workspace).dispose();
    }
  };
  return {
    open,
    closeSession,
    closeWorkspace,
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        () => disposePendingSessions(sessions),
        () =>
          options.disposeWorkspaces
            ? disposeExternalPool(workspaces)
            : Promise.resolve(workspaces.clear()),
      ]);
      sessionKeysByWorkspace.clear();
      return closing;
    },
  };
}

class ExternalScopeClosedError extends Error {}

function unavailableReason(
  poolClosed: boolean,
  workspaceClosed: boolean,
  sessionClosed: boolean,
): string | undefined {
  if (poolClosed) {
    return '外部运行器会话池已关闭。';
  }
  if (workspaceClosed) {
    return '外部运行器工作区作用域已关闭。';
  }
  return sessionClosed ? '外部运行器会话作用域已关闭。' : undefined;
}

function assertScopeOpen(
  poolClosed: boolean,
  workspaceClosed: boolean,
  sessionClosed: boolean,
): void {
  const reason = unavailableReason(poolClosed, workspaceClosed, sessionClosed);
  if (reason !== undefined) {
    throw new ExternalScopeClosedError(reason);
  }
}

async function disposePendingSession<TSession extends { dispose(): void }>(
  pending: Promise<TSession>,
): Promise<void> {
  try {
    (await pending).dispose();
  } catch (error) {
    if (!(error instanceof ExternalScopeClosedError)) {
      throw error;
    }
  }
}

async function disposePendingSessions<TSession extends { dispose(): void }>(
  sessions: Map<string, Promise<TSession>>,
): Promise<void> {
  try {
    await cleanupExternalResources(
      [...sessions.values()].map((session) => () => disposePendingSession(session)),
    );
  } finally {
    sessions.clear();
  }
}

function cached<T>(
  pool: Map<string, Promise<T>>,
  key: string,
  open: () => T | Promise<T>,
): Promise<T> {
  let resource = pool.get(key);
  if (resource === undefined) {
    resource = Promise.resolve().then(open);
    pool.set(key, resource);
    const opened = resource;
    void opened.catch(() => {
      if (pool.get(key) === opened) {
        pool.delete(key);
      }
    });
  }
  return resource;
}
