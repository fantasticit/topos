/**
 * 限流闸在**模型客户端**这一层的接线。
 *
 * 三条性质各自守着一个真实踩过的坑：
 *
 *  1. **额度按尝试计**，不按 `call()` 计——端点数的是它收到的请求数，退避重发的那一次
 *     它照样算（用户实测那条错误里 `quota: 15` 而 `used: 31`）。
 *  2. **不配即不限流**，行为与从前一字不差。本包不猜额度（见 `rate-limit.ts` 文件头）。
 *  3. **排队要说出来**，否则用户看到的只是"卡住了"；但一轮拥塞只说一次，
 *     否则 15/min 的额度下每一个请求都会带一条一模一样的告警。
 */
import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import { createModelRateLimiter } from '@/model/rate-limit';
import type { SessionEvent } from '@/session/types';

import { collectEvents, collectTelemetry, createFakeTransport, messagesOf, usage } from './support';

const HISTORY: readonly SessionEvent[] = [
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '干活' },
];

const REQUEST = { model: 'topos-test-model', messages: messagesOf(HISTORY) };

const DONE = [
  { type: 'message_start', messageId: 'm1' },
  { type: 'text_delta', text: '好' },
  { type: 'stop', reason: 'end_turn' },
  { type: 'usage', usage: usage() },
] as const;

interface FakeClock {
  now(): number;
  sleep(ms: number): Promise<void>;
  advance(ms: number): void;
}

function fakeClock(): FakeClock {
  let current = 0;
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += ms;
    },
    advance: (ms: number) => {
      current += ms;
    },
  };
}

const noticeCodes = (collector: ReturnType<typeof collectEvents>): readonly string[] =>
  collector.events
    .filter((event) => event.type === 'notice')
    .map((event) => (event as { code?: string }).code ?? '');

describe('模型客户端 · 限流闸', () => {
  it('退避重发的那一次也要过闸：端点数的是请求数，不是调用数', async () => {
    const clock = fakeClock();
    const telemetry = collectTelemetry();
    const transport = createFakeTransport({
      attempts: [
        { throws: Object.assign(new Error('每分钟只准 15 次'), { status: 429 }) },
        { chunks: [...DONE] },
      ],
    });

    const outcome = await createModelClient({
      transport,
      telemetry: telemetry.sink,
      rateLimiter: createModelRateLimiter({
        limit: 1,
        windowMs: 1000,
        now: clock.now,
        sleep: clock.sleep,
      }),
      // 退避本身不占时间：这条用例要量的是**闸**让它等了多久。
      retry: { baseDelayMs: 0, random: () => 0, sleep: async () => {} },
    }).call(REQUEST);

    expect(outcome.attempts).toBe(2);
    // 第二次尝试撞上还没滑出去的第一次，因此等满一个窗口。
    // 闸若按 `call()` 计，这个数会是 0——那正是"退了又撞"的成因。
    expect(telemetry.last()['topos.model.rate_limit_wait_ms']).toBe(1000);
  });

  it('不装闸就一次也不等：本包不猜额度，也不偷偷内置一个', async () => {
    const telemetry = collectTelemetry();
    const collector = collectEvents();
    const client = createModelClient({
      transport: createFakeTransport({ attempts: [{ chunks: [...DONE] }] }),
      telemetry: telemetry.sink,
      events: collector.sink,
    });

    // 连发 20 次：任何一个"合理的内置缺省"（15/min 一类）都会在这中间跳闸。
    for (let index = 0; index < 20; index += 1) {
      await client.call(REQUEST);
    }

    expect(telemetry.records.map((record) => record['topos.model.rate_limit_wait_ms'])).toEqual(
      Array.from({ length: 20 }, () => 0),
    );
    expect(noticeCodes(collector)).toEqual([]);
  });

  it('排队会告诉用户为什么卡着，但一轮拥塞只说一次；缓过来之后再堵会再说', async () => {
    const clock = fakeClock();
    const collector = collectEvents();
    const client = createModelClient({
      transport: createFakeTransport({ attempts: [{ chunks: [...DONE] }] }),
      events: collector.sink,
      rateLimiter: createModelRateLimiter({
        limit: 1,
        windowMs: 1000,
        now: clock.now,
        sleep: clock.sleep,
      }),
    });

    await client.call(REQUEST); // 不排队
    await client.call(REQUEST); // 堵上了 → 说一次
    await client.call(REQUEST); // 还在堵 → 不再重复
    clock.advance(5000);
    await client.call(REQUEST); // 缓过来了，不排队
    await client.call(REQUEST); // 又堵上了 → 再说一次

    expect(noticeCodes(collector)).toEqual(['MODEL_RATE_LIMIT_WAIT', 'MODEL_RATE_LIMIT_WAIT']);
  });
});
