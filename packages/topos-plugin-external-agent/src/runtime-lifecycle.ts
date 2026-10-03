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
  const open = (workspaceId: string, sessionId: string): Promise<TSession> => {
    const key = sessionCacheKey(workspaceId, sessionId);
    return cached(sessions, key, () =>
      cached(workspaces, workspaceId, () => options.openWorkspace(workspaceId)).then((workspace) =>
        options.openSession(workspace, sessionId),
      ),
    );
  };
  let closing: Promise<void> | undefined;
  return {
    open,
    close(): Promise<void> {
      closing ??= cleanupExternalResources([
        () => disposeExternalPool(sessions),
        () =>
          options.disposeWorkspaces
            ? disposeExternalPool(workspaces)
            : Promise.resolve(workspaces.clear()),
      ]);
      return closing;
    },
  };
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
