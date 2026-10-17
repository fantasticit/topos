/**
 * 模型请求的限流闸：**排队再发**，而不是撞了 429 再退避。
 *
 * 重试（`retry.ts`）解决的是"撞了怎么办"，这里解决的是"别撞"。两者不可互相替代：
 * 每分钟 15 次的额度意味着平均每 4 秒才发得出一个，而退避是各自为战的——并发的
 * 四个派生运行各退各的，谁也不知道另外三个也在占同一份额度，于是一起退、一起冲、
 * 再一起撞。
 */
import { describe, expect, it } from 'vitest';

import { createModelRateLimiter } from '@/model/rate-limit';
import { isModelError } from '@/model/types';

interface FakeClock {
  now(): number;
  sleep(ms: number): Promise<void>;
  advance(ms: number): void;
}

/**
 * 虚拟时钟：`sleep` 直接把钟拨过去。
 *
 * 用例因此既不睡墙钟也不依赖定时器精度——"睡 N 毫秒然后直接断言"是本仓明令禁止的，
 * 而限流的每一条性质都是关于时间的。
 */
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

/** 任意一个长 `windowMs` 的窗口里最多落了几次请求。滑动窗口守的就是这个数。 */
function maxInAnyWindow(times: readonly number[], windowMs: number): number {
  return times.reduce(
    (max, start) =>
      Math.max(max, times.filter((at) => at >= start && at < start + windowMs).length),
    0,
  );
}

describe('模型限流闸', () => {
  it('额度用完之后，新请求排到最早那次滑出窗口才放行', async () => {
    const clock = fakeClock();
    const limiter = createModelRateLimiter({
      limit: 3,
      windowMs: 1000,
      now: clock.now,
      sleep: clock.sleep,
    });
    const admitted: number[] = [];
    const take = async (): Promise<void> => {
      await limiter.acquire();
      admitted.push(clock.now());
    };

    await take();
    clock.advance(900);
    await Promise.all([take(), take(), take(), take(), take()]);

    /*
     * 固定窗口在这里会给出 [0, 900, 900, 1000, 1000, 1000]——边界一到就整份额度
     * 重新发一遍，于是 900~1000 这 100 毫秒里挤进 5 个请求。端点那一侧是滑动的，
     * 那正是「配了 15/min 却被判 used: 31」的形状。
     */
    expect(admitted).toEqual([0, 900, 900, 1000, 1900, 1900]);
    expect(maxInAnyWindow(admitted, 1000)).toBe(3);
  });

  it('排队先来先走：后到的请求不会插队把先到的饿死', async () => {
    const clock = fakeClock();
    const limiter = createModelRateLimiter({
      limit: 1,
      windowMs: 100,
      now: clock.now,
      sleep: clock.sleep,
    });
    const served: { name: string; at: number }[] = [];

    await Promise.all(
      ['甲', '乙', '丙'].map(async (name) => {
        await limiter.acquire();
        served.push({ name, at: clock.now() });
      }),
    );

    expect(served).toEqual([
      { name: '甲', at: 0 },
      { name: '乙', at: 100 },
      { name: '丙', at: 200 },
    ]);
  });

  it('运行被掐掉时，排在闸前的请求立刻放弃，既不占额度也不拖住后面的人', async () => {
    const clock = fakeClock();
    const controller = new AbortController();
    const limiter = createModelRateLimiter({
      limit: 1,
      windowMs: 1000,
      now: clock.now,
      // 等待途中用户按了停：闸必须当场放人，而不是把这一觉睡完。
      sleep: async (ms: number) => {
        controller.abort(new Error('用户掐了这次运行'));
        clock.advance(ms);
      },
    });

    await limiter.acquire();
    const queued = limiter.acquire({ signal: controller.signal });
    const behind = limiter.acquire();

    const failure = await queued.then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isModelError(failure, 'MODEL_ABORTED')).toBe(true);
    // 后面那个等到 0 毫秒：被掐掉的请求没有把额度位占走（占走的话它得再等 1000）。
    await expect(behind).resolves.toBe(0);
  });

  it('额度写成 0 是配置错误，在装配处就拒绝，而不是把每个请求都挂死', () => {
    const thrown = ((): unknown => {
      try {
        return createModelRateLimiter({ limit: 0 });
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isModelError(thrown, 'MODEL_RATE_LIMIT_INVALID')).toBe(true);
  });

  it('真的要等的时候先说一声，而且是在等之前说——晚说的通知解释不了那段卡顿', async () => {
    const clock = fakeClock();
    const queued: { waitMs: number; limit: number; windowMs: number }[] = [];
    const sawQueueNoticeBeforeSleeping: boolean[] = [];
    const limiter = createModelRateLimiter({
      limit: 1,
      windowMs: 1000,
      now: clock.now,
      sleep: async (ms: number) => {
        sawQueueNoticeBeforeSleeping.push(queued.length > 0);
        clock.advance(ms);
      },
    });

    const first = await limiter.acquire({ onQueued: (info) => queued.push(info) });
    const second = await limiter.acquire({ onQueued: (info) => queued.push(info) });

    expect({ first, second }).toEqual({ first: 0, second: 1000 });
    expect(queued).toEqual([{ waitMs: 1000, limit: 1, windowMs: 1000 }]);
    expect(sawQueueNoticeBeforeSleeping).toEqual([true]);
  });
});
