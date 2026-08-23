/**
 * 模型请求的限流闸：**排队再发**，而不是撞了再退避。
 *
 * `retry.ts` 那条路答的是"撞了 429 怎么办"，这一条答的是"别撞"。两者必须同时在：
 * 端点回的是 `{"type":"RPM","quota":15,"used":31}` 这种句子时，退避只能把一次
 * 确定的失败摊平成一串失败——每分钟 15 次意味着平均 4 秒才发得出一个，而**退避是
 * 各自为战的**：并发的四个子代理各退各的，谁也不知道另外三个也在占同一份额度，
 * 于是一起退、一起冲、再一起撞。
 *
 * ## 三条设计取舍
 *
 * 1. **闸是一个对象，不是一个数字。** 额度是端点上的一份共享资源，因此"共享"必须
 *    是**同一个实例**这件事本身，而不是"两处配了同一个数"。配置里给数字的形态在这里
 *    是错的：每个子代理各按那个数造一个闸，等于把 15/min 变成 4 × 15/min。
 *
 * 2. **滑动窗口，不是固定窗口，也不是令牌桶。**
 *    - 固定窗口在边界上放行双倍：前 30 秒用完 15 个、跨过边界又发 15 个，一分钟内
 *      30 个——那正是 `used: 31` 的形状。
 *    - 令牌桶（容量 15、每 4 秒回一个）在满桶起步时同样会超：t=0 一次性放 15 个，
 *      其后每 4 秒再放一个，任取 60 秒窗口最多能数到 29 个。
 *    - 滑动窗口日志（只记最近 `limit` 次的时刻）给出的恰好是端点在检查的那个不变量：
 *      **任意一个 `windowMs` 长的窗口里不超过 `limit` 次**。代价是 O(limit) 个数字，
 *      15/min 这种额度下就是 15 个 number。
 *
 * 3. **本模块不内置任何额度。** 与 `AgentContextConfig.limitTokens` 同一条理由：
 *    不同端点、不同套餐的 RPM 不同，且只写在各家文档里。猜一个表出来，换端点那天
 *    它会静默过期，而过期的额度比没有额度更危险。**不配即不限流**，行为与从前一字不差。
 */
import { defaultSleep } from './retry.js';
import { ModelError } from './types.js';

/** 缺省窗口长度。RPM 是端点侧最常见的口径，因此是一分钟。 */
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;

export interface ModelRateLimiterOptions {
  /**
   * 一个窗口里允许发出的请求数。**只能由部署方给**，本包不猜（见文件头第 3 条）。
   * 必须是 ≥ 1 的整数：0 或负数意味着每个请求都永远等下去，那是配置错误不是限流。
   */
  readonly limit: number;
  /** 窗口长度（毫秒），缺省 `DEFAULT_RATE_LIMIT_WINDOW_MS`。 */
  readonly windowMs?: number | undefined;
  /** 时钟，注入以便测试确定复现（与 `AgentConfig.now` 同一规矩）。 */
  readonly now?: (() => number) | undefined;
  /** 等待的实现，注入以便测试不睡墙钟（与 `RetryOptions.sleep` 同一规矩）。 */
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}

export interface RateLimitQueueInfo {
  /** 这一次预计要等多久（毫秒）。 */
  readonly waitMs: number;
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitAcquireOptions {
  /**
   * 中止信号。一次运行被用户掐掉时，**排队中的请求不该继续等**——它等到的额度位
   * 只会立刻被丢掉，同时还占着队列拖住后面真正要用的人。
   */
  readonly signal?: AbortSignal | undefined;
  /**
   * 真的要排队时的回调，**在等之前调用**（晚说的通知解释不了它要解释的那段卡顿），
   * 一次 `acquire` 至多一次。
   *
   * **判重刻意不做在闸里**，尽管闸是共享的：事件出口是每个客户端各自的，且子代理
   * 那一份被刻意掐掉了（`composition/subagent.ts`）。判重挂在共享的闸上，就会出现
   * "拥塞的第一个恰好是子代理 → 用户什么也看不到"的形态。
   */
  readonly onQueued?: ((info: RateLimitQueueInfo) => void) | undefined;
}

export interface ModelRateLimiter {
  /** 取一个额度位。返回实际排了多久（毫秒），0 即没排队。 */
  acquire(options?: RateLimitAcquireOptions): Promise<number>;
}

function assertUsableLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new ModelError(
      'MODEL_RATE_LIMIT_INVALID',
      `模型限流额度必须是不小于 1 的整数，收到的是 ${String(limit)}。` +
        '这是一处配置错误，因此在装配处就拒绝：放行它的话，每一个模型请求都会在闸前' +
        '永远等下去，而现象是整个运行毫无理由地卡死。不想限流就别装这个闸。',
      { category: 'fatal' },
    );
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new ModelError('MODEL_ABORTED', '运行已被中止，排队中的模型请求不再等待。', {
      category: 'fatal',
      cause: signal.reason,
    });
  }
}

export function createModelRateLimiter(options: ModelRateLimiterOptions): ModelRateLimiter {
  assertUsableLimit(options.limit);
  const limit = options.limit;
  const windowMs = options.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  /** 最近若干次放行的时刻，升序。长度**永不超过 `limit`**——只在没满时才追加。 */
  const stamps: number[] = [];
  /** 排队的尾巴。串起来是为了先来先走：不串的话，唤醒顺序由定时器决定，先到的会被饿死。 */
  let tail: Promise<unknown> = Promise.resolve();

  const prune = (at: number): void => {
    const edge = at - windowMs;
    let drop = 0;
    while (drop < stamps.length && (stamps[drop] as number) <= edge) {
      drop += 1;
    }
    stamps.splice(0, drop);
  };

  const admit = async (call: RateLimitAcquireOptions): Promise<number> => {
    let waited = 0;
    let told = false;
    for (;;) {
      throwIfAborted(call.signal);
      const at = now();
      prune(at);
      if (stamps.length < limit) {
        stamps.push(at);
        return waited;
      }
      // 剪枝之后 `stamps[0] + windowMs > at` 必然成立，因此这个等待恒为正数——
      // 不会退化成一个空转的忙等。
      const waitMs = (stamps[0] as number) + windowMs - at;
      if (!told) {
        call.onQueued?.({ waitMs, limit, windowMs });
        told = true;
      }
      await sleep(waitMs, call.signal);
      // 记实际过去的时间，不记打算等的时间：中止会让这一觉提前醒。
      waited += Math.max(0, now() - at);
    }
  };

  return {
    acquire(call: RateLimitAcquireOptions = {}): Promise<number> {
      const mine = tail.then(() => admit(call));
      // 尾巴接的是**咽掉失败**的那一份：一个被中止的等待者不许把它后面的所有人
      // 一起带走——那会把"用户按了停"变成"整条队列从此不动"。
      tail = mine.catch(() => undefined);
      return mine;
    },
  };
}
