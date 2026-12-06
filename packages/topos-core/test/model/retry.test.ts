import { describe, expect, it } from 'vitest';

import { SandboxUnavailableError } from '@/exec/sandbox';
import { RETRY_POLICIES, callWithRetry, classifyFailure, type RetryOptions } from '@/model/retry';
import { ModelError, isModelError, type FailureCategory } from '@/model/types';

import { recordingSleep } from './support';

/** 端点侧的失败：传输层把 HTTP 状态原样挂在错误上，分级只看结构化字段。 */
function httpFailure(status: number, message: string, retryAfterMs?: number): Error {
  return Object.assign(new Error(message), { status, retryAfterMs });
}

function categoryOf(error: unknown): FailureCategory {
  return classifyFailure(error).category;
}

/** 跑一次必失败的调用，返回 [尝试次数, 抛出的东西]。 */
async function runFailing(
  error: unknown,
  options: RetryOptions = {},
): Promise<{ attempts: number; thrown: unknown }> {
  let attempts = 0;
  const thrown = await callWithRetry(async () => {
    attempts += 1;
    throw error;
  }, options).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  return { attempts, thrown };
}

describe('model/retry 错误分级', () => {
  it('429 判为限流，529 / 503 判为服务过载，两者都可重试', () => {
    expect(categoryOf(httpFailure(429, '限流'))).toBe('rate-limit');
    expect(categoryOf(httpFailure(529, '过载'))).toBe('overloaded');
    expect(categoryOf(httpFailure(503, '暂不可用'))).toBe('overloaded');
    expect(RETRY_POLICIES['rate-limit'].strategy).toBe('backoff');
    expect(RETRY_POLICIES.overloaded.strategy).toBe('backoff');
  });

  it('401 / 403 判为鉴权，404 判为模型不存在，两者一律不重试', () => {
    expect(categoryOf(httpFailure(401, '无效凭证'))).toBe('auth');
    expect(categoryOf(httpFailure(403, '无权访问'))).toBe('auth');
    expect(categoryOf(httpFailure(404, '模型不存在'))).toBe('not-found');
    expect(RETRY_POLICIES.auth.maxRetries).toBe(0);
    expect(RETRY_POLICIES['not-found'].maxRetries).toBe(0);
  });

  it('400 且文本指向上下文超长时判为上下文超限，其余 400 判为不可重试的请求错误', () => {
    expect(categoryOf(httpFailure(400, 'prompt is too long: 250000 tokens'))).toBe(
      'context-overflow',
    );
    expect(categoryOf(httpFailure(400, 'unknown field "reasoning_effort"'))).toBe('fatal');
  });

  it('连接类错误判为网络中断——按错误码判，不按文案猜', () => {
    expect(categoryOf(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).toBe(
      'network',
    );
    expect(categoryOf(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))).toBe('network');
  });

  it('没有状态码时端点自己的码就是全部判据——流中途出错正是这种形状', () => {
    // OpenAI 形状的流式响应在中途出错时，错误以一条 `data: {"error": ...}` 事件到达，
    // 那条事件**没有状态码**。表里没有这几个码，一次典型的中途限流会被判成
    // 「认不出来的失败」而立即放弃。
    const byCode = (code: string): string =>
      classifyFailure(Object.assign(new Error('端点原文'), { code })).category;

    expect(byCode('rate_limit_exceeded')).toBe('rate-limit');
    expect(byCode('server_error')).toBe('overloaded');
    expect(byCode('invalid_api_key')).toBe('auth');
    expect(byCode('model_not_found')).toBe('not-found');
    // 端点的码原样保留，不被换成本模块的泛化分类。
    expect(
      classifyFailure(Object.assign(new Error('x'), { code: 'rate_limit_exceeded' })).error.code,
    ).toBe('rate_limit_exceeded');
  });

  it('与「参数写错」共用的含糊码不许登记——登记它等于对写错的请求反复重试', () => {
    // `invalid_request_error` 同时表示「上下文超长」「模型名写错」「字段名写错」，
    // 从码上分不出来。它必须落到 fatal，由措辞表在有状态码时另行分流。
    expect(
      classifyFailure(Object.assign(new Error('unknown field'), { code: 'invalid_request_error' }))
        .category,
    ).toBe('fatal');
  });

  it('沙箱不可用是 fail-closed，且**保留下层接缝的错误码**，不被泛化成网络错误', () => {
    const classified = classifyFailure(new SandboxUnavailableError(['seatbelt']));

    expect(classified.category).toBe('sandbox-unavailable');
    expect(classified.error.code).toBe('SANDBOX_UNAVAILABLE');
    expect(RETRY_POLICIES['sandbox-unavailable'].strategy).toBe('fail-closed');
  });

  it('认不出来的东西判为不可重试，绝不当成网络抖动反复重试', () => {
    const classified = classifyFailure('传输层返回了一个字符串');

    expect(classified.category).toBe('fatal');
    expect(classified.error.code).toBe('MODEL_UNKNOWN');
  });

  it('已分级过的错误再次分级保持同一码与同一类别（幂等，不层层改写）', () => {
    const first = classifyFailure(httpFailure(429, '限流'));
    const again = classifyFailure(first.error);

    expect(again.category).toBe('rate-limit');
    expect(again.error).toBe(first.error);
  });

  it('分级后的错误可直接转成协议层的结构化错误，可重试性随类别而定', () => {
    expect(classifyFailure(httpFailure(429, '限流')).error.toToposError()).toEqual({
      code: 'MODEL_RATE_LIMITED',
      message: '限流',
      retryable: true,
      category: 'rate-limit',
    });
    expect(classifyFailure(httpFailure(401, '无效凭证')).error.toToposError()).toEqual({
      code: 'MODEL_UNAUTHORIZED',
      message: '无效凭证',
      retryable: false,
      category: 'auth',
    });
  });

  it('请求体超限（413 或其原因短语）按上下文溢出处理，走裁剪历史那条路', () => {
    expect(classifyFailure(httpFailure(413, '')).category).toBe('context-overflow');
    expect(classifyFailure(httpFailure(400, 'Payload Too Large')).category).toBe(
      'context-overflow',
    );
  });

  it('输出退化只重试一次：再退化一次就是这段上下文上的稳定行为', () => {
    expect(RETRY_POLICIES['degenerate-output']).toEqual({ strategy: 'backoff', maxRetries: 1 });
    expect(classifyFailure({ code: 'MODEL_DEGENERATE_OUTPUT' }).category).toBe('degenerate-output');
  });

  it('分级表覆盖全部类别——新增一类却忘了定策略，这条会红', () => {
    const categories = Object.keys(RETRY_POLICIES).sort();

    expect(categories).toEqual(
      [
        'auth',
        'cache-unsupported',
        'context-overflow',
        'degenerate-output',
        'fatal',
        'network',
        'not-found',
        'overloaded',
        'quota-exhausted',
        'rate-limit',
        'sandbox-unavailable',
        'streaming-unsupported',
      ].sort(),
    );
  });
});

describe('model/retry 重试执行', () => {
  it('限流走指数退避 + 抖动，且每次重试都发出宿主可见的事件', async () => {
    const { sleep, delays } = recordingSleep();
    const seen: string[] = [];

    const { attempts, thrown } = await runFailing(httpFailure(429, '限流'), {
      sleep,
      random: () => 0.5,
      baseDelayMs: 500,
      onRetry: (info) => seen.push(`${info.category}:${info.attempt}->${info.nextAttempt}`),
    });

    expect(attempts).toBe(6);
    expect(delays).toEqual([375, 750, 1500, 3000, 6000]);
    expect(seen).toEqual([
      'rate-limit:1->2',
      'rate-limit:2->3',
      'rate-limit:3->4',
      'rate-limit:4->5',
      'rate-limit:5->6',
    ]);
    expect(isModelError(thrown, 'MODEL_RATE_LIMITED')).toBe(true);
    expect((thrown as ModelError).attempts).toBe(6);
  });

  it('抖动确实生效：随机源不同，退避时长不同', async () => {
    const { sleep, delays } = recordingSleep();

    await runFailing(httpFailure(429, '限流'), { sleep, random: () => 0, baseDelayMs: 500 });

    expect(delays).toEqual([250, 500, 1000, 2000, 4000]);
  });

  it('尊重重试提示：端点给了 Retry-After 就按它等，不用自己算的退避', async () => {
    const { sleep, delays } = recordingSleep();

    await runFailing(httpFailure(429, '限流', 2_000), { sleep, random: () => 0.5 });

    expect(delays).toEqual([2_000, 2_000, 2_000, 2_000, 2_000]);
  });

  it('重试提示也有上限：超过阈值就终止，而不是照单全收把运行挂在那里', async () => {
    const { sleep, delays } = recordingSleep();

    // 缺省上限是 2 × maxDelayMs；给一个明显超出的提示。
    const { attempts, thrown } = await runFailing(httpFailure(429, '限流', 3_600_000), { sleep });

    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
    // 码与类别原样保留（下层身份必须一路带到宿主），但 retryable 变成假：
    // 我们已经决定不再试，宿主读到"可重试"就会自己立刻再发一遍。
    expect(isModelError(thrown, 'MODEL_RATE_LIMITED')).toBe(true);
    expect((thrown as ModelError).retryable).toBe(false);
    expect((thrown as ModelError).message).toMatch(/3600000/);
    expect((thrown as ModelError).message).toMatch(/上限/);
    // 端点原文不能被理由顶掉：排障时要看的是它。
    expect((thrown as ModelError).message).toMatch(/限流/);
  });

  it('阈值可调，且判据是"超过就不试"而不是"截断到阈值继续试"', async () => {
    const { sleep, delays } = recordingSleep();

    const withinCeiling = await runFailing(httpFailure(429, '限流', 5_000), {
      sleep,
      maxRetryAfterMs: 5_000,
    });
    expect(withinCeiling.attempts).toBe(6);
    // 恰好等于阈值：照端点说的等，一毫秒都不打折。
    expect(delays).toEqual([5_000, 5_000, 5_000, 5_000, 5_000]);

    const overCeiling = await runFailing(httpFailure(429, '限流', 5_001), {
      sleep,
      maxRetryAfterMs: 5_000,
    });
    expect(overCeiling.attempts).toBe(1);
    expect(delays).toHaveLength(5);
  });

  it('退避有上限，不会指数涨到天上去', async () => {
    const { sleep, delays } = recordingSleep();

    await runFailing(httpFailure(529, '过载'), {
      sleep,
      random: () => 1,
      baseDelayMs: 1_000,
      maxDelayMs: 3_000,
    });

    expect(delays).toEqual([1_000, 2_000, 3_000, 3_000, 3_000]);
  });

  it('鉴权失败立即终止：一次尝试、零次退避、错误可被程序分流', async () => {
    const { sleep, delays } = recordingSleep();
    const retries: unknown[] = [];

    const { attempts, thrown } = await runFailing(httpFailure(401, '无效凭证'), {
      sleep,
      onRetry: (info) => retries.push(info),
    });

    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
    expect(retries).toEqual([]);
    expect(isModelError(thrown, 'MODEL_UNAUTHORIZED')).toBe(true);
  });

  it('余额耗尽：429 带 insufficient_quota 不当限流退避，一次即终止', async () => {
    const { sleep, delays } = recordingSleep();
    const quota = Object.assign(new Error('You exceeded your current quota'), {
      status: 429,
      code: 'insufficient_quota',
    });

    const { attempts, thrown } = await runFailing(quota, { sleep });

    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
    expect(isModelError(thrown)).toBe(true);
    expect((thrown as ModelError).category).toBe('quota-exhausted');
    // 端点自己的码原样保留（D3 铁律），类别是独立的一条轴。
    expect((thrown as ModelError).code).toBe('insufficient_quota');
  });

  it('余额耗尽：402 与只带类型的额度标识同样不重试，且类别随错误帧送到宿主', async () => {
    const { sleep } = recordingSleep();
    const byStatus = await runFailing(httpFailure(402, 'Insufficient Balance'), { sleep });
    const byType = await runFailing(
      Object.assign(new Error('suspended'), { status: 429, type: 'exceeded_current_quota_error' }),
      { sleep },
    );
    const midStream = await runFailing(
      Object.assign(new Error('billing'), { code: 'billing_error' }),
      { sleep },
    );

    for (const run of [byStatus, byType, midStream]) {
      expect(run.attempts).toBe(1);
      expect((run.thrown as ModelError).toToposError()).toMatchObject({
        category: 'quota-exhausted',
        retryable: false,
      });
    }
    expect((byStatus.thrown as ModelError).code).toBe('MODEL_QUOTA_EXHAUSTED');
  });

  it('模型不存在同样不重试', async () => {
    const { attempts, thrown } = await runFailing(httpFailure(404, '没有这个模型'));

    expect(attempts).toBe(1);
    expect(isModelError(thrown, 'MODEL_NOT_FOUND')).toBe(true);
  });

  it('上下文超限：先裁剪再重试**一次**，仍失败则终止——裁剪只会发生一次', async () => {
    const { sleep, delays } = recordingSleep();
    let trims = 0;

    const { attempts, thrown } = await runFailing(httpFailure(400, 'prompt is too long'), {
      sleep,
      adapt: {
        'trim-history': () => {
          trims += 1;
          return true;
        },
      },
    });

    expect(attempts).toBe(2);
    expect(trims).toBe(1);
    expect(delays).toEqual([0]);
    expect(isModelError(thrown, 'MODEL_CONTEXT_OVERFLOW')).toBe(true);
    expect((thrown as ModelError).adaptations).toEqual(['trim-history']);
  });

  it('裁剪成功后请求通过，则不再有第三次尝试', async () => {
    let attempts = 0;
    const value = await callWithRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) {
          throw httpFailure(400, 'context length exceeded');
        }
        return 'ok';
      },
      { sleep: async () => undefined, adapt: { 'trim-history': () => true } },
    );

    expect(value).toBe('ok');
    expect(attempts).toBe(2);
  });

  it('没有可裁剪的历史（裁剪器返回 false）时立即终止，不做无意义的重试', async () => {
    const { attempts, thrown } = await runFailing(httpFailure(400, 'prompt is too long'), {
      adapt: { 'trim-history': () => false },
    });

    expect(attempts).toBe(1);
    expect(isModelError(thrown, 'MODEL_CONTEXT_OVERFLOW')).toBe(true);
  });

  it('根本没提供裁剪器时也立即终止', async () => {
    const { attempts } = await runFailing(httpFailure(400, 'prompt is too long'));

    expect(attempts).toBe(1);
  });

  it('沙箱不可用：终止且不重试，错误码原样传出（不得降级为不受限执行）', async () => {
    const { sleep, delays } = recordingSleep();
    const { attempts, thrown } = await runFailing(new SandboxUnavailableError([]), { sleep });

    expect(attempts).toBe(1);
    expect(delays).toEqual([]);
    expect((thrown as ModelError).code).toBe('SANDBOX_UNAVAILABLE');
    expect((thrown as ModelError).category).toBe('sandbox-unavailable');
  });

  it('网络中断按网络策略重试，上限比限流更紧', async () => {
    const { sleep, delays } = recordingSleep();
    const { attempts } = await runFailing(
      Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      { sleep, random: () => 0.5 },
    );

    expect(attempts).toBe(RETRY_POLICIES.network.maxRetries + 1);
    expect(delays.length).toBe(RETRY_POLICIES.network.maxRetries);
  });

  it('总尝试次数上限压得住单类别上限', async () => {
    const { attempts } = await runFailing(httpFailure(429, '限流'), {
      sleep: async () => undefined,
      maxAttempts: 2,
    });

    expect(attempts).toBe(2);
  });

  it('中止信号在退避期间到达时立刻放弃，不再发起新尝试', async () => {
    const controller = new AbortController();
    let attempts = 0;

    const thrown = await callWithRetry(
      async () => {
        attempts += 1;
        throw httpFailure(429, '限流');
      },
      {
        signal: controller.signal,
        sleep: async () => {
          controller.abort();
        },
      },
    ).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(attempts).toBe(1);
    expect(isModelError(thrown, 'MODEL_ABORTED')).toBe(true);
  });

  it('不注入睡眠时用真实定时器等待，退避照样发生', async () => {
    const started = Date.now();
    const { attempts } = await runFailing(httpFailure(429, '限流'), {
      maxAttempts: 2,
      baseDelayMs: 20,
      random: () => 1,
    });

    expect(attempts).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });

  it('真实退避期间被中止时立即醒来放弃，不空等到时间到', async () => {
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 5);

    const thrown = await callWithRetry(
      async () => {
        throw httpFailure(429, '限流');
      },
      { signal: controller.signal, baseDelayMs: 60_000, random: () => 1 },
    ).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(isModelError(thrown, 'MODEL_ABORTED')).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('改法生效后的重试不等待——请求都改过了，等待没有任何意义', async () => {
    const started = Date.now();
    const { attempts } = await runFailing(httpFailure(400, 'prompt is too long'), {
      adapt: { 'trim-history': () => true },
    });

    expect(attempts).toBe(2);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('传给宿主的重试事件带足归因字段：类别、错误码、等待时长', async () => {
    const infos: Record<string, unknown>[] = [];

    await runFailing(httpFailure(429, '限流', 1_500), {
      sleep: async () => undefined,
      maxAttempts: 2,
      onRetry: (info) =>
        infos.push({
          category: info.category,
          code: info.code,
          delayMs: info.delayMs,
          attempt: info.attempt,
        }),
    });

    expect(infos).toEqual([
      { category: 'rate-limit', code: 'MODEL_RATE_LIMITED', delayMs: 1_500, attempt: 1 },
    ]);
  });
});
