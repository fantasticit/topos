type Cleanup = () => void | Promise<void>;

/** 安装账本先封住 owner，再等待在飞工厂交还资源；迟到句柄也必须归还。 */
export function createPluginOwnedResources() {
  const blocked = new Set<string>();
  const cleanups: { owner: string; dispose: Cleanup }[] = [];
  const pending = new Map<Promise<unknown>, string>();
  let closed = false;
  let draining: Promise<void> = Promise.resolve();
  const unavailable = (owner: string) => closed || blocked.has(owner);
  const add = (owner: string, dispose: Cleanup): void => {
    if (unavailable(owner) && ![...pending.values()].includes(owner)) {
      throw new Error(`插件 ${owner} 已撤销，不能新增资源。`);
    }
    cleanups.push({ owner, dispose });
  };
  const drainOnce = async (owners?: ReadonlySet<string>): Promise<void> => {
    const errors: unknown[] = [];
    await Promise.allSettled(
      [...pending].filter(([, owner]) => !owners || owners.has(owner)).map(([task]) => task),
    );
    const selected = cleanups.filter((one) => !owners || owners.has(one.owner));
    for (let index = cleanups.length - 1; index >= 0; index -= 1) {
      if (!owners || owners.has(cleanups[index]!.owner)) {
        cleanups.splice(index, 1);
      }
    }
    for (const one of selected.reverse()) {
      try {
        await one.dispose();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, '插件资源释放失败。');
    }
  };
  const drain = (owners?: ReadonlySet<string>): Promise<void> => {
    const result = draining.then(() => drainOnce(owners));
    draining = result.catch(() => undefined);
    return result;
  };
  return {
    unavailable,
    add,
    blockPlugins(owners: readonly string[]): void {
      owners.forEach((owner) => blocked.add(owner));
    },
    async revokePlugins(owners: readonly string[]): Promise<void> {
      owners.forEach((owner) => blocked.add(owner));
      await drain(new Set(owners));
    },
    async run<T>(
      owner: string,
      create: () => Promise<T>,
      dispose?: (value: T) => void | Promise<void>,
    ): Promise<T> {
      if (unavailable(owner)) {
        throw new Error(`插件 ${owner} 已撤销。`);
      }
      const task = (async () => {
        const value = await create();
        if (dispose) {
          add(owner, () => dispose(value));
        }
        if (unavailable(owner)) {
          throw new Error(`插件 ${owner} 已撤销。`);
        }
        return value;
      })();
      pending.set(task, owner);
      try {
        const value = await task;
        if (unavailable(owner)) {
          throw new Error(`插件 ${owner} 已撤销。`);
        }
        return value;
      } finally {
        pending.delete(task);
      }
    },
    async dispose(): Promise<void> {
      closed = true;
      await drain();
    },
  };
}
