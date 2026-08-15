/**
 * 按帧合并（design D2.5 纪律③）。
 *
 * 模型每几十毫秒吐一次增量，而 ink 每次状态变化都会重绘整棵树。逐次 `setState`
 * 于是变成"每收到三个字就重排一次界面"——在长会话上这不是慢一点，是卡死。
 *
 * 合并的语义要精确，否则会引入两类各自更糟的 bug：
 *
 *  - **不能丢**：合并是把 N 次提交并成 1 次，不是把 N 条事件并成 1 条。
 *    整批原样交出去，归约器逐条处理。
 *  - **不能拖**：终止性事件（运行收尾、需要用户应答）必须立刻可见。
 *    为此有 `flush()`，调用方在这些事件上主动排空，而不是等下一个窗口。
 */

/** 一帧的时长（≈60fps）。合并窗口取它：肉眼看不出延迟，重绘次数降一个量级。 */
export const FRAME_INTERVAL_MS = 16;

/** 定时器句柄。抽象成不透明类型，测试可以换成一个手动推进的假时钟。 */
export type TimerHandle = unknown;

export interface CoalescerOptions<T> {
  /** 合并窗口，缺省一帧。 */
  readonly intervalMs?: number;
  /** 提交整批。**一定会被调用且批非空**。 */
  readonly commit: (batch: readonly T[]) => void;
  readonly setTimer?: (task: () => void, ms: number) => TimerHandle;
  readonly clearTimer?: (handle: TimerHandle) => void;
}

export interface Coalescer<T> {
  push(item: T): void;
  /** 立刻提交当前积压。批为空则什么都不做。 */
  flush(): void;
  /** 丢弃积压并停表。组件卸载时必须调用，否则定时器会往已卸载的树里 setState。 */
  dispose(): void;
  readonly pending: number;
}

export function createCoalescer<T>(options: CoalescerOptions<T>): Coalescer<T> {
  const intervalMs = options.intervalMs ?? FRAME_INTERVAL_MS;
  const setTimer = options.setTimer ?? ((task, ms): TimerHandle => setTimeout(task, ms));
  const clearTimer =
    options.clearTimer ?? ((handle: TimerHandle): void => clearTimeout(handle as NodeJS.Timeout));

  let queue: T[] = [];
  let timer: TimerHandle | undefined;
  let disposed = false;

  const stop = (): void => {
    if (timer !== undefined) {
      clearTimer(timer);
      timer = undefined;
    }
  };

  const commitNow = (): void => {
    stop();
    if (queue.length === 0) {
      return;
    }
    const batch = queue;
    queue = [];
    options.commit(batch);
  };

  return {
    push(item: T): void {
      if (disposed) {
        return;
      }
      queue.push(item);
      if (timer === undefined) {
        // **首帧不延迟到窗口末尾也不立即提交**：统一等一个窗口，
        // 这样"一次一条"和"一次一百条"的重绘次数相同，行为可预测。
        timer = setTimer(commitNow, intervalMs);
      }
    },
    flush(): void {
      if (disposed) {
        return;
      }
      commitNow();
    },
    dispose(): void {
      disposed = true;
      stop();
      queue = [];
    },
    get pending(): number {
      return queue.length;
    },
  };
}
