/**
 * 超时接缝。
 *
 * 单独一个文件、且**可注入**，是因为审批与提问的超时语义相反（一个判拒绝、
 * 一个判未作答），而这两条分支若只能靠真的等下去来测，就等于没测——
 * 没有人会在单测里等五分钟，于是那两行代码会一直是"看起来对"的状态。
 *
 * 默认实现必须**可取消**：审批往往在几十毫秒内就有了答复，留一个五分钟的
 * 定时器不清，进程退出就要多挂五分钟。
 */

export interface Countdown {
  /** 到点后兑现。 */
  readonly expired: Promise<void>;
  /** 提前拿到答复时调用，清掉底层计时器。 */
  cancel(): void;
}

/** 起一个倒计时。注入以便测试确定复现（"立刻到点"或"永不到点"）。 */
export type TimeoutSeam = (ms: number) => Countdown;

export const defaultTimeoutSeam: TimeoutSeam = (ms: number): Countdown => {
  let cancel = (): void => {};
  const expired = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    cancel = (): void => {
      clearTimeout(timer);
    };
  });
  return { expired, cancel };
};

/** 永不到点：`timeoutMs <= 0` 表示"不设超时"，此时不该起任何计时器。 */
const NEVER: Countdown = { expired: new Promise<void>(() => {}), cancel: () => {} };

export interface DeadlineOptions {
  readonly timeoutMs: number;
  readonly timer: TimeoutSeam;
  readonly signal: AbortSignal | undefined;
}

export type SettleReason = 'answered' | 'timeout' | 'aborted' | 'failed';

export interface Settled<T> {
  readonly reason: SettleReason;
  readonly value: T | undefined;
  readonly error: unknown;
}

function abortSignalPromise(signal: AbortSignal | undefined): {
  promise: Promise<void>;
  detach: () => void;
} {
  if (signal === undefined) {
    return { promise: new Promise<void>(() => {}), detach: () => {} };
  }
  if (signal.aborted) {
    return { promise: Promise.resolve(), detach: () => {} };
  }
  let detach = (): void => {};
  const promise = new Promise<void>((resolve) => {
    const onAbort = (): void => resolve();
    signal.addEventListener('abort', onAbort, { once: true });
    detach = (): void => {
      signal.removeEventListener('abort', onAbort);
    };
  });
  return { promise, detach };
}

/**
 * 等一件事，但不无限等。
 *
 * 三种结局各自独立回报（答复 / 超时 / 中止 / 通道抛错），**由调用方决定它们各自
 * 意味着什么**——这正是权限与提问能在同一套机制上采取相反降级方向的原因。
 * 本函数自己不做任何安全判断。
 */
export async function settleWithin<T>(
  task: () => Promise<T>,
  options: DeadlineOptions,
): Promise<Settled<T>> {
  const countdown = options.timeoutMs > 0 ? options.timer(options.timeoutMs) : NEVER;
  const aborted = abortSignalPromise(options.signal);
  const finish = (): void => {
    countdown.cancel();
    aborted.detach();
  };

  // 通道抛错要变成一个**结局**而不是异常：调用方必须能对它做出与超时不同的处置。
  const answered = task().then(
    (value): Settled<T> => ({ reason: 'answered', value, error: undefined }),
    (error: unknown): Settled<T> => ({ reason: 'failed', value: undefined, error }),
  );

  try {
    return await Promise.race([
      answered,
      countdown.expired.then((): Settled<T> => ({
        reason: 'timeout',
        value: undefined,
        error: undefined,
      })),
      aborted.promise.then((): Settled<T> => ({
        reason: 'aborted',
        value: undefined,
        error: undefined,
      })),
    ]);
  } finally {
    finish();
  }
}
