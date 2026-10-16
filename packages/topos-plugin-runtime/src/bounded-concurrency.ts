/** 有界并发池：同时在途的任务不超过 `limit`，其余排队；空位释放后按序入场。 */
export function boundedPool(limit: number): {
  run<T>(task: () => T | Promise<T>): Promise<T>;
} {
  let active = 0;
  const waiting: Array<() => void> = [];
  return {
    async run(task) {
      while (active >= limit) {
        // eslint-disable-next-line no-await-in-loop -- 排队等空位，空位释放后重新检查。
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      active += 1;
      try {
        return await task();
      } finally {
        active -= 1;
        waiting.shift()?.();
      }
    },
  };
}

/**
 * 等所有任务落定后再返回；有失败则抛出第一个（按传入顺序）错误。
 * 与 `Promise.all` 的区别：不会在第一个失败时就返回，让还在后台写盘的兄弟任务与调用方随后的清理竞态。
 */
export async function settleAll<T>(tasks: readonly Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(tasks);
  const values: T[] = [];
  for (const result of results) {
    if (result.status === 'rejected') {
      throw result.reason;
    }
    values.push(result.value);
  }
  return values;
}
