/**
 * 错误分级与重试（design D3 的分级表）。
 *
 * | 类别 | 判据 | 策略 |
 * |---|---|---|
 * | 限流 | 429 | 指数退避 + 抖动；尊重 `Retry-After`；上限 5 次 |
 * | 服务过载 | 529 / 503 / 5xx | 同上 |
 * | 网络中断、流中途断开 | 连接错误码 | 重试；已收到的增量不重复交付（见 `stream.ts`） |
 * | 请求超限 | 400 且文本指向上下文超长 | **不盲目重试**：先裁剪历史再重试一次 |
 * | 鉴权 / 配置错误 | 401 / 403 / 404 | **不重试**，立即以可读原因终止 |
 * | 额度耗尽 | 402，或端点的余额耗尽码（先于 429 判） | **不重试**：等多久余额都不会回来 |
 * | 沙箱不可用 | `SANDBOX_UNAVAILABLE` | **fail-closed**，终止，绝不降级为不受限执行 |
 * | 输出退化 | 流上认出周期重复（`degenerate.ts`） | 中止本次生成，**只重试一次** |
 *
 * 两条铁律落在代码里的位置：
 *
 *  - **重试必须对宿主可见**——`onRetry` 是必经之路，`client.ts` 把它转成 `notice` 事件。
 *    没有它，用户看到的只是长时间卡住。
 *  - **保留下层接缝的结构化错误**——`classifyFailure` 优先沿用错误自带的 `code`，
 *    只在它确实没有码时才给一个本模块的码。分类给出的是**类别**这条独立的轴，
 *    不是用来覆盖身份的。
 *
 * 「认不出来的错误」一律判 `fatal` 而非 `network`：把未知当成可重试的抖动，
 * 会让一个必然失败的请求安静地重发五遍。
 */
import { isContextOverflowCode, isContextOverflowMessage } from './overflow.js';
import {
  ModelError,
  isModelError,
  type Adaptation,
  type FailureCategory,
  type ModelErrorInit,
} from './types.js';

export const RETRY_STRATEGIES = ['backoff', 'adapt-once', 'none', 'fail-closed'] as const;
export type RetryStrategy = (typeof RETRY_STRATEGIES)[number];

export interface CategoryPolicy {
  readonly strategy: RetryStrategy;
  /** 该类别最多重试几次（不含首次尝试）。 */
  readonly maxRetries: number;
  /** `adapt-once` 专用：先做哪种改动再重试。 */
  readonly adaptation?: Adaptation;
}

/**
 * 分级策略表。写成 `Record<FailureCategory, …>`：新增一个类别却忘了定策略，编译当场失败。
 */
export const RETRY_POLICIES: Readonly<Record<FailureCategory, CategoryPolicy>> = {
  'rate-limit': { strategy: 'backoff', maxRetries: 5 },
  overloaded: { strategy: 'backoff', maxRetries: 5 },
  // 网络类的上限更紧：连不上通常不会因为多等一会儿就好，而每次重试都在拖长用户的等待。
  network: { strategy: 'backoff', maxRetries: 3 },
  'context-overflow': { strategy: 'adapt-once', maxRetries: 1, adaptation: 'trim-history' },
  'cache-unsupported': { strategy: 'adapt-once', maxRetries: 1, adaptation: 'disable-cache' },
  'streaming-unsupported': {
    strategy: 'adapt-once',
    maxRetries: 1,
    adaptation: 'disable-streaming',
  },
  auth: { strategy: 'none', maxRetries: 0 },
  'quota-exhausted': { strategy: 'none', maxRetries: 0 },
  'not-found': { strategy: 'none', maxRetries: 0 },
  'sandbox-unavailable': { strategy: 'fail-closed', maxRetries: 0 },
  // 只试一次：同一个请求再退化一次，说明是这个模型在这段上下文上的稳定行为，
  // 再试只是把"一直没结果"拖得更长。
  'degenerate-output': { strategy: 'backoff', maxRetries: 1 },
  fatal: { strategy: 'none', maxRetries: 0 },
};

const RETRYABLE_STRATEGIES: ReadonlySet<RetryStrategy> = new Set(['backoff', 'adapt-once']);

/**
 * 已经带码的错误如何归类。下层接缝的码也登记在这里，且**不改写**它们的码。
 *
 * 表里有一组是**端点自己的错误码**（`rate_limit_exceeded` 一类，出处见下方注释）。
 * 它们不是可有可无的补充：OpenAI 形状的流式响应在**中途**出错时，错误以一条
 * `data: {"error": ...}` 事件到达，SDK 把它包成一个**没有状态码**的错误——
 * 那时候码就是全部判据。表里没有它，一次典型的中途限流会被判成「认不出来的失败」
 * 而立即放弃。
 */
const CODE_CATEGORIES: Readonly<Record<string, FailureCategory>> = {
  MODEL_RATE_LIMITED: 'rate-limit',
  MODEL_OVERLOADED: 'overloaded',
  MODEL_NETWORK: 'network',
  MODEL_CONTEXT_OVERFLOW: 'context-overflow',
  MODEL_UNAUTHORIZED: 'auth',
  MODEL_QUOTA_EXHAUSTED: 'quota-exhausted',
  MODEL_NOT_FOUND: 'not-found',
  MODEL_STREAMING_UNSUPPORTED: 'streaming-unsupported',
  MODEL_CACHE_UNSUPPORTED: 'cache-unsupported',
  SANDBOX_UNAVAILABLE: 'sandbox-unavailable',
  MODEL_DEGENERATE_OUTPUT: 'degenerate-output',
  ECONNRESET: 'network',
  ECONNREFUSED: 'network',
  ECONNABORTED: 'network',
  ETIMEDOUT: 'network',
  EPIPE: 'network',
  ENOTFOUND: 'network',
  EAI_AGAIN: 'network',
  UND_ERR_SOCKET: 'network',
  // ── 端点自己的错误码（OpenAI 形状，端点方公开文档）────────────────────
  // 只登记**语义明确到能决定策略**的那几个。含糊的（`invalid_request_error`
  // 这种与「参数写错」共用的码）一律不登记：登记它等于对一个字段名写错的请求
  // 反复重试。
  rate_limit_exceeded: 'rate-limit',
  server_error: 'overloaded',
  invalid_api_key: 'auth',
  model_not_found: 'not-found',
  // 余额耗尽。OpenAI 以 429 + `insufficient_quota` 报，月之暗面以 429 + 类型
  // `exceeded_current_quota_error` 报：都必须先于「429 即限流」命中，否则会被退避重试五次。
  insufficient_quota: 'quota-exhausted',
  exceeded_current_quota_error: 'quota-exhausted',
  // ── Anthropic Messages 的错误类型（`error.type`，端点方公开文档）──────────
  // 流中途的 `event: error` 没有状态码，类型就是全部判据。`invalid_request_error`
  // 与上面同理不登记。
  billing_error: 'quota-exhausted',
  rate_limit_error: 'rate-limit',
  overloaded_error: 'overloaded',
  api_error: 'overloaded',
  authentication_error: 'auth',
  permission_error: 'auth',
  not_found_error: 'not-found',
  request_too_large: 'context-overflow',
};

/** 类别没有自带码时用的缺省码。 */
const CATEGORY_CODES: Readonly<Record<FailureCategory, string>> = {
  'rate-limit': 'MODEL_RATE_LIMITED',
  overloaded: 'MODEL_OVERLOADED',
  network: 'MODEL_NETWORK',
  'context-overflow': 'MODEL_CONTEXT_OVERFLOW',
  'cache-unsupported': 'MODEL_CACHE_UNSUPPORTED',
  'streaming-unsupported': 'MODEL_STREAMING_UNSUPPORTED',
  auth: 'MODEL_UNAUTHORIZED',
  'quota-exhausted': 'MODEL_QUOTA_EXHAUSTED',
  'not-found': 'MODEL_NOT_FOUND',
  'sandbox-unavailable': 'SANDBOX_UNAVAILABLE',
  'degenerate-output': 'MODEL_DEGENERATE_OUTPUT',
  fatal: 'MODEL_UNKNOWN',
};

function fieldOf(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function categoryForStatus(status: number, message: string): FailureCategory {
  if (status === 402) {
    return 'quota-exhausted';
  }
  if (status === 429) {
    return 'rate-limit';
  }
  if (status === 401 || status === 403) {
    return 'auth';
  }
  if (status === 404) {
    return 'not-found';
  }
  // 413：请求体超过端点上限。历史里内联的图最容易撞上它，处置与上下文溢出相同——裁剪历史再发。
  if (status === 413) {
    return 'context-overflow';
  }
  if (status >= 500) {
    return 'overloaded';
  }
  // 状态码 400 本身说明不了是哪种非法请求，只能匹配文本（措辞表见 `overflow.ts`）。
  // 匹配不上就退回 `fatal`——**宁可不重试，也不要对一个字段名写错的请求反复裁剪历史**。
  if (isContextOverflowMessage(message)) {
    return 'context-overflow';
  }
  return 'fatal';
}

function registeredCategory(key: string | undefined): FailureCategory | undefined {
  return key === undefined || !Object.hasOwn(CODE_CATEGORIES, key)
    ? undefined
    : CODE_CATEGORIES[key];
}

function categoryOf(
  code: string | undefined,
  type: string | undefined,
  status: number | undefined,
  message: string,
): {
  category: FailureCategory;
  fromStatus: boolean;
} {
  const byCode = registeredCategory(code);
  if (byCode !== undefined) {
    return { category: byCode, fromStatus: false };
  }
  // 端点给了专用码就不必猜文本。`fromStatus: false` 保证它自己的码被原样保留（D3 铁律）。
  if (isContextOverflowCode(code)) {
    return { category: 'context-overflow', fromStatus: false };
  }
  // 码认不出时再看端点的错误类型——有的端点只在类型里说「余额耗尽」。类型不是码，
  // 与状态码推出的类别一样用类别缺省码，端点的原码（若有）不被当作身份冒用。
  const byType = registeredCategory(type);
  if (byType !== undefined) {
    return { category: byType, fromStatus: true };
  }
  if (status !== undefined) {
    return { category: categoryForStatus(status, message), fromStatus: true };
  }
  return { category: 'fatal', fromStatus: false };
}

export interface ClassifiedFailure {
  readonly error: ModelError;
  readonly category: FailureCategory;
}

/**
 * 把任何抛出来的东西归类，并保留它已有的结构化身份。
 *
 * 已经归过类的 `ModelError` 原样返回（同一个对象）：分类是幂等的，
 * 层层改写只会让最外层那个最没有信息量的分类胜出。
 */
export function classifyFailure(value: unknown): ClassifiedFailure {
  if (isModelError(value) && value.category !== undefined) {
    return { error: value, category: value.category };
  }
  const rawCode = fieldOf(value, 'code');
  const code = typeof rawCode === 'string' && rawCode !== '' ? rawCode : undefined;
  const rawType = fieldOf(value, 'type');
  const type = typeof rawType === 'string' && rawType !== '' ? rawType : undefined;
  const rawStatus = fieldOf(value, 'status');
  const status = typeof rawStatus === 'number' ? rawStatus : undefined;
  const rawRetryAfter = fieldOf(value, 'retryAfterMs');
  const message = value instanceof Error ? value.message : String(value);

  const { category, fromStatus } = categoryOf(code, type, status, message);
  const init: ModelErrorInit = {
    status,
    retryAfterMs: typeof rawRetryAfter === 'number' ? rawRetryAfter : undefined,
    category,
    retryable: RETRYABLE_STRATEGIES.has(RETRY_POLICIES[category].strategy),
    cause: value,
    violation: isModelError(value) ? value.violation : undefined,
  };
  // 状态码推出来的类别没有自带码，用类别缺省码；否则一律沿用下层给的码。
  const resolved = fromStatus
    ? (CATEGORY_CODES[category] ?? 'MODEL_UNKNOWN')
    : (code ?? CATEGORY_CODES[category]);
  return { error: new ModelError(resolved, message, init), category };
}

export interface RetryAttemptInfo {
  /** 刚刚失败的是第几次尝试（从 1 开始）。 */
  readonly attempt: number;
  readonly nextAttempt: number;
  readonly category: FailureCategory;
  readonly code: string;
  readonly delayMs: number;
  readonly adaptation: Adaptation | undefined;
  readonly error: ModelError;
}

export interface RetryOptions {
  /** 总尝试次数上限（含首次）。缺省 6，即最多 5 次重试。 */
  readonly maxAttempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  /**
   * 端点重试提示（`Retry-After`）的**上限**，缺省 `2 × maxDelayMs`（即 60 秒）。
   *
   * 超过它**不是截断到上限继续等**，而是直接终止（design D3：「尊重」不等于无条件服从）。
   * 截断会让调用方以为自己仍在按端点的指示重试，实际早已偏离——而端点说"90 秒后再来"
   * 时，30 秒后再去撞一次除了多一次失败什么也不会得到。
   *
   * 缺省取 `maxDelayMs` 的两倍而不是与它相等：`maxDelayMs` 约束的是**我们自己**
   * 那条指数退避曲线的猜测，而 `Retry-After` 是端点给出的事实，信息量更高，
   * 值得多让一步。但它仍然必须有界——不设界，一个回了 `Retry-After: 3600` 的坏端点
   * 就能把整轮运行挂起一小时，此时退避算法的上限完全不生效。
   */
  readonly maxRetryAfterMs?: number;
  /** 抖动的随机源，注入以便测试确定复现。 */
  readonly random?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly signal?: AbortSignal | undefined;
  /** 每次重试前的回调。**这是重试对宿主可见的唯一出口**。 */
  readonly onRetry?: (info: RetryAttemptInfo) => void;
  /** 「改一次再试一次」的改法。返回 false 表示改不动，此时立即终止而不是空转。 */
  readonly adapt?: Partial<Record<Adaptation, () => boolean | Promise<boolean>>>;
}

const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 30_000;

/**
 * 缺省等待：到点或被中止都解开，**不抛**——抛不抛由调用方的下一次信号检查决定。
 *
 * 转出去给 `rate-limit.ts` 用：限流闸的等待与退避的等待要的是同一件事（可被中止、
 * 可被注入替换），各写一份的话，"中止时不再空等"这条性质迟早只在其中一处成立。
 */
export async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

function throwIfAborted(signal: AbortSignal | undefined, attempts: number): void {
  if (signal?.aborted === true) {
    throw new ModelError('MODEL_ABORTED', '运行已被中止，不再发起新的模型请求。', {
      category: 'fatal',
      attempts,
      cause: signal.reason,
    });
  }
}

/** 等距抖动：一半固定、一半随机。纯指数退避会让同时被限流的客户端同步重发。 */
function backoffDelay(retryIndex: number, options: RetryOptions): number {
  const base = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const full = Math.min(base * 2 ** retryIndex, options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS);
  return Math.round(full / 2 + (options.random ?? Math.random)() * (full / 2));
}

/** 端点提示的上限相对于自有退避上限的倍数。理由见 `maxRetryAfterMs` 的说明。 */
const RETRY_AFTER_CEILING_FACTOR = 2;

function retryAfterCeiling(options: RetryOptions): number {
  return (
    options.maxRetryAfterMs ??
    RETRY_AFTER_CEILING_FACTOR * (options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS)
  );
}

interface RetryDecision {
  readonly retry: boolean;
  readonly delayMs: number;
  readonly adaptation: Adaptation | undefined;
  /** 非空即"不重试，且这是一条要讲给人听的理由"。 */
  readonly refusal?: string | undefined;
}

const STOP: RetryDecision = { retry: false, delayMs: 0, adaptation: undefined };

/**
 * 端点的重试提示该怎么处置。
 *
 * 三种结局：没给提示（按退避走）、给了且在上限内（照它等）、给了但超上限（终止）。
 */
function honorRetryAfter(
  hint: number | undefined,
  options: RetryOptions,
): { readonly delayMs: number | undefined; readonly refusal: string | undefined } {
  if (hint === undefined || !Number.isFinite(hint) || hint < 0) {
    return { delayMs: undefined, refusal: undefined };
  }
  const ceiling = retryAfterCeiling(options);
  if (hint <= ceiling) {
    return { delayMs: hint, refusal: undefined };
  }
  return {
    delayMs: undefined,
    refusal:
      `端点要求等待 ${hint} 毫秒后再试，超过了本次运行接受的上限 ${ceiling} 毫秒，` +
      '因此不再重试而是就此终止。把等待截断到上限继续重试是更糟的选择：' +
      '那会让调用方以为自己仍在按端点的指示重试，实际早已偏离，且几乎必然再撞一次同样的拒绝。',
  };
}

/**
 * 决定要不要再试一次。
 *
 * `adapt-once` 不会退化成无限重试的机械保证在这里：每种改法记在 `used` 里，
 * 用过一次就永不再用——「裁剪后仍超限」因此只能终止，不可能再裁一次。
 */
async function decide(
  category: FailureCategory,
  error: ModelError,
  state: { attempt: number; retries: Map<FailureCategory, number>; used: Set<Adaptation> },
  options: RetryOptions,
): Promise<RetryDecision> {
  const policy = RETRY_POLICIES[category];
  if (state.attempt >= (options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)) {
    return STOP;
  }
  if (policy.strategy === 'adapt-once') {
    const adaptation = policy.adaptation;
    if (adaptation === undefined || state.used.has(adaptation)) {
      return STOP;
    }
    const apply = options.adapt?.[adaptation];
    if (apply === undefined || !(await apply())) {
      return STOP;
    }
    state.used.add(adaptation);
    // 改完立刻重试：等待对一个已经改过的请求没有任何意义。
    return { retry: true, delayMs: 0, adaptation };
  }
  if (policy.strategy !== 'backoff') {
    return STOP;
  }
  const retries = state.retries.get(category) ?? 0;
  if (retries >= policy.maxRetries) {
    return STOP;
  }
  // 先看端点的提示能不能接受，再记这一次重试：超上限时我们根本不重试，
  // 记上去会让"用了几次预算"这个数比事实多一。
  const hinted = honorRetryAfter(error.retryAfterMs, options);
  if (hinted.refusal !== undefined) {
    return { ...STOP, refusal: hinted.refusal };
  }
  state.retries.set(category, retries + 1);
  return {
    retry: true,
    delayMs: hinted.delayMs ?? backoffDelay(retries, options),
    adaptation: undefined,
  };
}

/**
 * 拒绝重试，并把原因讲清楚。
 *
 * **码与类别原样保留**（D3 铁律：下层接缝的结构化身份必须一路带到宿主）——
 * 变的只有消息与 `retryable`：既然我们已经决定不再试，就不该让宿主读到"可重试"
 * 然后立刻自己再发一遍。端点原文附在后面，排障时要看的是它。
 */
function refuseWithReason(
  error: ModelError,
  reason: string,
  context: Pick<ModelErrorInit, 'attempts' | 'adaptations'>,
): ModelError {
  return new ModelError(error.code, `${reason}（端点原文：${error.message}）`, {
    status: error.status,
    retryAfterMs: error.retryAfterMs,
    category: error.category,
    retryable: false,
    cause: error.cause,
    violation: error.violation,
    attempts: context.attempts,
    adaptations: context.adaptations,
  });
}

/**
 * 按分级表执行一次可能重试的调用。
 *
 * 终止时抛出的永远是**分级后的 `ModelError`**，带上尝试次数与用过的改法——
 * 宿主据此能回答「重试过几次」「裁剪过没有」，而不必去猜。
 */
export async function callWithRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const state = {
    attempt: 0,
    retries: new Map<FailureCategory, number>(),
    used: new Set<Adaptation>(),
  };
  const sleep = options.sleep ?? defaultSleep;

  for (;;) {
    throwIfAborted(options.signal, state.attempt);
    state.attempt += 1;
    try {
      return await operation(state.attempt);
    } catch (raw: unknown) {
      const { error, category } = classifyFailure(raw);
      const decision = await decide(category, error, state, options);
      if (!decision.retry) {
        const context = { attempts: state.attempt, adaptations: [...state.used] };
        throw decision.refusal === undefined
          ? error.withContext(context)
          : refuseWithReason(error, decision.refusal, context);
      }
      options.onRetry?.({
        attempt: state.attempt,
        nextAttempt: state.attempt + 1,
        category,
        code: error.code,
        delayMs: decision.delayMs,
        adaptation: decision.adaptation,
        error,
      });
      await sleep(decision.delayMs, options.signal);
    }
  }
}
