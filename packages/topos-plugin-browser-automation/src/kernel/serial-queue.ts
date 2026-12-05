/**
 * 按键串行：同一个键的任务按提交顺序一个接一个跑，不同键互不阻塞。
 * 任务失败只交给它自己的调用方，不连累排在后面的任务。
 *
 * 任务可以带取消信号。信号中止时调用方立刻以 `BROWSER_CANCELLED` 结算：还没轮到的任务
 * 轮到时不执行；已经在跑的任务撤不回来，队列等它自己收场之后才放行下一个——同一个键上
 * 始终只有一个任务在跑。
 */
import { BrowserKernelError, throwIfCancelled } from './errors.js';

/** `work` 与取消信号谁先到算谁的。 */
function settleOnAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new BrowserKernelError('BROWSER_CANCELLED'));
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export function createSerialQueue() {
  const tails = new Map<string, Promise<void>>();
  return {
    run<T>(key: string, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve();
      const result = previous.then(() => {
        throwIfCancelled(signal);
        return task();
      });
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
      return signal === undefined ? result : settleOnAbort(result, signal);
    },
  };
}

export type SerialQueue = ReturnType<typeof createSerialQueue>;
