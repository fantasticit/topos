/**
 * 空闲回收的计时：没有在途的调用、距最后一次调用结束满时限，就让持有方回收浏览器。
 *
 * - 有调用在途时不计时；最后一个在途调用结束的那一刻重新起算。
 * - 到点时页面上最近一次用户输入（见 `userInput`）距今不满时限，就推迟到「那次输入 + 时限」再判。
 *   用户输入不分是谁产生的：驱动库的动作同样产生可信事件，但它们都落在调用期间，早于调用结束，
 *   而到点时离调用结束已满时限，所以它们在这个判据下不起作用（探针结论见
 *   `research/spike-playwright.md` 第 10 节）。
 * - 到点时持有方说「此刻不能回收」（见 `IdleRecycleHooks.held`），就顺延一个时限再查。
 * - 浏览器没在运行时不挂定时器。
 */

/** 浏览器空闲多久之后回收。与本机引擎宿主的空闲时限一致。 */
export const IDLE_RECYCLE_MS = 10 * 60_000;

/** 内核用的时钟与定时接口；测试换成由用例推进的时钟。 */
export interface KernelTimers {
  /** 当前时刻，毫秒。与 `set` 的时限同一个时间尺度。 */
  now(): number;
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** 真实定时器。不拖住宿主进程的退出。 */
export const SYSTEM_TIMERS: KernelTimers = {
  now: () => Date.now(),
  set(run, ms) {
    const timer = setTimeout(run, ms);
    timer.unref();
    return timer;
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface IdleRecycleHooks {
  readonly idleMs: number;
  readonly timers: KernelTimers;
  isRunning(): boolean;
  /** 到点了但此刻不能回收。 */
  held(): boolean;
  recycle(): void;
}

export function createIdleRecycle(hooks: IdleRecycleHooks) {
  let inFlight = 0;
  let handle: unknown;
  let disposed = false;
  let lastUserInput = -Infinity;

  const disarm = () => {
    if (handle !== undefined) {
      hooks.timers.clear(handle);
      handle = undefined;
    }
  };
  const arm = (ms = hooks.idleMs) => {
    disarm();
    if (!disposed && inFlight === 0 && hooks.isRunning()) {
      handle = hooks.timers.set(onDue, ms);
    }
  };
  function onDue() {
    handle = undefined;
    const sinceInput = hooks.timers.now() - lastUserInput;
    if (sinceInput < hooks.idleMs) {
      arm(hooks.idleMs - sinceInput);
    } else if (hooks.held()) {
      arm();
    } else {
      hooks.recycle();
    }
  }

  return {
    /** 把一段工作记为在途：期间不计时，结束后重新起算。 */
    async track<T>(work: () => Promise<T>): Promise<T> {
      inFlight += 1;
      disarm();
      try {
        return await work();
      } finally {
        inFlight -= 1;
        arm();
      }
    },
    /** 页面上出现了用户输入：记下此刻。不动定时器，到点时再看。 */
    userInput() {
      lastUserInput = hooks.timers.now();
    },
    /** 撤掉定时器，之后不再回收。 */
    dispose() {
      disposed = true;
      disarm();
    },
  };
}
