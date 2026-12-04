/**
 * 按键串行：同一个键的任务按提交顺序一个接一个跑，不同键互不阻塞。
 * 任务失败只交给它自己的调用方，不连累排在后面的任务。
 */
export function createSerialQueue() {
  const tails = new Map<string, Promise<void>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve();
      const result = previous.then(task);
      const tail = result.then(
        () => undefined,
        () => undefined,
      );
      tails.set(key, tail);
      void tail.then(() => {
        // 后面没有新任务接上来才清掉，否则会把别人的队尾删了。
        if (tails.get(key) === tail) {
          tails.delete(key);
        }
      });
      return result;
    },
  };
}

export type SerialQueue = ReturnType<typeof createSerialQueue>;
