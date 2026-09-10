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
