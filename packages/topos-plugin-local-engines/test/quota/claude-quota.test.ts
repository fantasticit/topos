/**
 * P2-10：Claude Code 订阅额度的读取、换算、限频与有效性判定（插件内）。
 *
 * 数据只来自 SDK 已声明的接口：`Query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`
 * （`sdk.d.ts:3442`，响应 `SDKControlGetUsageResponse` `sdk.d.ts:4729`）；`rate_limit_event`
 * （`sdk.d.ts:6389`）只作重读的触发器。有效样本取自脱敏录制 `claude-catalog-1796132881724.jsonl`
 * 第 9 行（七日已用 25、ISO 重置时刻）。时钟一律注入，不睡眠。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  CLAUDE_QUOTA_MIN_INTERVAL_MS,
  CLAUDE_USAGE_METHOD,
  ClaudeQuota,
  claudeQuotaOf,
} from '@/quota/claude-quota.js';
import { loadRecording } from '@test/fixtures/engine/recording.js';

const FILE = 'claude-catalog-1796132881724.jsonl';
const SHA = '5b96d103dc8acc242971b3b5cb8657893af6eabae0bdcc8e0991f57ae0d2cbef';
const recordedUsage = loadRecording(FILE, SHA).find((line) => line.line === 9)!.data as Record<
  string,
  unknown
>;
/** 录制里的重置时刻（ISO 8601）换成毫秒。 */
const RESETS_AT = Date.parse('2026-12-03T06:00:00.036821+00:00');
const T0 = RESETS_AT - 3 * 24 * 3600_000;
const SOURCE = 'anthropic';

function usageWith(sevenDay: unknown, extra: Record<string, unknown> = {}) {
  return {
    ...recordedUsage,
    rate_limits: { ...(recordedUsage.rate_limits as object), seven_day: sevenDay },
    ...extra,
  };
}

function clock(start = T0) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

function quotaWith(probe: () => Promise<unknown>, time = clock()) {
  return { quota: new ClaudeQuota({ sourceId: SOURCE, now: time.now, probe }), time };
}

function querySource(read: () => Promise<unknown>) {
  const method = vi.fn(read);
  return { source: { [CLAUDE_USAGE_METHOD]: method }, method };
}

describe('用量响应 → 来源额度快照', () => {
  it('录制样本：七日已用 25 → 剩余 75、周窗口、重置与采集时刻', () => {
    expect(claudeQuotaOf(recordedUsage, SOURCE, T0)).toEqual({
      sourceId: SOURCE,
      state: 'available',
      window: 'week',
      remainingPercent: 75,
      resetsAt: RESETS_AT,
      capturedAt: T0,
    });
  });

  it('已用比例换算剩余：向下取整并夹到 0–100', () => {
    const remaining = (utilization: number) =>
      claudeQuotaOf(usageWith({ utilization, resets_at: null }), SOURCE, T0).remainingPercent;
    expect(remaining(25.4)).toBe(74);
    expect(remaining(130)).toBe(0);
    expect(remaining(-5)).toBe(100);
  });

  it('非订阅登录：不提供限额、没有订阅类型、没有周窗口都判为不提供订阅额度', () => {
    const states = [
      { ...recordedUsage, rate_limits_available: false, rate_limits: null },
      { ...recordedUsage, subscription_type: null },
      usageWith(null),
      usageWith(undefined),
    ].map((response) => claudeQuotaOf(response, SOURCE, T0));
    expect(states.map((one) => one.state)).toEqual([
      'not-subscription',
      'not-subscription',
      'not-subscription',
      'not-subscription',
    ]);
    expect(states.every((one) => one.remainingPercent === undefined)).toBe(true);
  });

  it('形状不认识或周窗口没有数值即视为读取失败（抛出），不编一个数字', () => {
    expect(() => claudeQuotaOf(null, SOURCE, T0)).toThrow();
    expect(() => claudeQuotaOf({ rate_limits: {} }, SOURCE, T0)).toThrow();
    expect(() =>
      claudeQuotaOf(usageWith({ utilization: null, resets_at: null }), SOURCE, T0),
    ).toThrow();
  });
});

describe('读取来源与限频', () => {
  it('没有活动会话：起一次探测读取；60 秒内再问不再起，满 60 秒才再读', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const { quota, time } = quotaWith(probe);

    await expect(quota.snapshot()).resolves.toMatchObject({ remainingPercent: 75 });
    time.advance(CLAUDE_QUOTA_MIN_INTERVAL_MS - 1);
    await quota.snapshot();
    expect(probe).toHaveBeenCalledTimes(1);
    time.advance(1);
    await quota.snapshot();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('同一时刻并发的几次询问只读一次', async () => {
    let release!: (value: unknown) => void;
    const probe = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          release = resolve;
        }),
    );
    const { quota } = quotaWith(probe);
    const pending = [quota.snapshot(), quota.snapshot(), quota.snapshot()];
    release(recordedUsage);

    const all = await Promise.all(pending);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(all.map((one) => one.remainingPercent)).toEqual([75, 75, 75]);
  });

  it('有活动会话：在它的 Query 上读（跳过历史转录扫描），不起探测进程', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const { quota } = quotaWith(probe);
    const { source, method } = querySource(async () => usageWith({ utilization: 40 }));
    quota.opened(source);

    await expect(quota.snapshot()).resolves.toMatchObject({ remainingPercent: 60 });
    expect(method).toHaveBeenCalledWith({ skipBehaviors: true });
    expect(probe).not.toHaveBeenCalled();
  });

  it('会话关闭后不再用它的 Query，回到探测', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const { quota } = quotaWith(probe);
    const { source, method } = querySource(async () => recordedUsage);
    quota.opened(source);
    quota.closed(source);

    await quota.snapshot();
    expect(method).not.toHaveBeenCalled();
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('限流事件：在发出它的 Query 上立即重读，不受 60 秒限频；其他消息不触发', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const { quota, time } = quotaWith(probe);
    let utilization = 25;
    const { source, method } = querySource(async () => usageWith({ utilization }));
    quota.opened(source);
    await quota.snapshot();
    expect(method).toHaveBeenCalledTimes(1);

    time.advance(1_000);
    quota.message(source, { type: 'assistant', message: {} });
    quota.message(source, { type: 'result', subtype: 'success' });
    expect(method).toHaveBeenCalledTimes(1);

    utilization = 31;
    quota.message(source, { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } });
    await expect(quota.snapshot()).resolves.toMatchObject({ remainingPercent: 69 });
    expect(method).toHaveBeenCalledTimes(2);
    expect(probe).not.toHaveBeenCalled();
  });
});

describe('有效性（P2-8 规则）', () => {
  it('读取失败：从未成功过 → 暂不可用；有旧的有效值 → 尚未更新且保留其采集与重置时刻', async () => {
    let fail = true;
    const probe = vi.fn(async () => {
      if (fail) {
        throw new Error('程序暂时不可用');
      }
      return recordedUsage;
    });
    const { quota, time } = quotaWith(probe);

    await expect(quota.snapshot()).resolves.toEqual({ sourceId: SOURCE, state: 'unavailable' });
    time.advance(CLAUDE_QUOTA_MIN_INTERVAL_MS);
    fail = false;
    await expect(quota.snapshot()).resolves.toMatchObject({ state: 'available' });
    const capturedAt = time.now();
    time.advance(CLAUDE_QUOTA_MIN_INTERVAL_MS);
    fail = true;

    await expect(quota.snapshot()).resolves.toEqual({
      sourceId: SOURCE,
      state: 'stale',
      resetsAt: RESETS_AT,
      capturedAt,
    });
  });

  it('Query 上没有用量方法（实验接口被移除）按读取失败处理', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const { quota } = quotaWith(probe);
    quota.opened({});

    await expect(quota.snapshot()).resolves.toEqual({ sourceId: SOURCE, state: 'unavailable' });
    expect(probe).not.toHaveBeenCalled();
  });

  it('重置时刻已过：旧的有效值转为尚未更新', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const time = clock(RESETS_AT - 30_000);
    const { quota } = quotaWith(probe, time);

    await expect(quota.snapshot()).resolves.toMatchObject({ state: 'available' });
    time.advance(30_000);
    probe.mockRejectedValueOnce(new Error('暂时不可用'));
    time.advance(CLAUDE_QUOTA_MIN_INTERVAL_MS);
    const after = await quota.snapshot();
    expect(after.state).toBe('stale');
    expect(after.remainingPercent).toBeUndefined();
  });

  it('重置时刻已过但限频内（未重读）：照实交出带重置时刻的快照，「已过期」由平台判', async () => {
    const probe = vi.fn(async () => recordedUsage);
    const time = clock(RESETS_AT - 1_000);
    const { quota } = quotaWith(probe, time);
    await quota.snapshot();
    time.advance(1_000);

    await expect(quota.snapshot()).resolves.toMatchObject({
      state: 'available',
      resetsAt: RESETS_AT,
    });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('不提供订阅额度之后再读失败：没有可沿用的数字，按暂不可用', async () => {
    const probe = vi.fn(async () => ({ ...recordedUsage, subscription_type: null }));
    const { quota, time } = quotaWith(probe);
    await expect(quota.snapshot()).resolves.toMatchObject({ state: 'not-subscription' });
    probe.mockRejectedValueOnce(new Error('暂时不可用'));
    time.advance(CLAUDE_QUOTA_MIN_INTERVAL_MS);

    await expect(quota.snapshot()).resolves.toEqual({ sourceId: SOURCE, state: 'unavailable' });
  });
});
