/**
 * P2-9：Codex 订阅额度的读取、换算、稀疏合并、限频与有效性判定（插件内）。
 *
 * 形状只取 `research/codex-schema`（codex-cli 0.171.0）：`account/read` 应答 `GetAccountResponse`
 * 的 `account.type`（`v2/GetAccountResponse.json`:4–69、:118）；`account/rateLimits/read` 应答
 * `GetAccountRateLimitsResponse.rateLimits`（`v2/GetAccountRateLimitsResponse.json`:253–269）里的
 * `primary` / `secondary` → `RateLimitWindow { usedPercent, windowDurationMins?, resetsAt? }`（:192–209）；
 * 更新通知 `account/rateLimits/updated` 是稀疏滚动更新（`v2/AccountRateLimitsUpdatedNotification.json`:172）。
 * 有效样本取自脱敏录制 `codex-catalog-1796131557528.jsonl` 第 9 行（primary = 10080 分钟、已用 99、
 * 秒级重置时刻）。时钟一律注入，不睡眠。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  CODEX_QUOTA_MIN_INTERVAL_MS,
  CodexQuota,
  readCodexQuota,
  type CodexQuotaReading,
} from '@/quota/codex-quota.js';
import { record } from '@/providers/shared.js';
import { loadRecording } from '@test/fixtures/engine/recording.js';

const CATALOG = '4e6abaff0e2b679a2690335ca48aaad6e48471904cfc7b44189722d201349e6f';
const recorded = record(
  record(
    loadRecording('codex-catalog-1796131557528.jsonl', CATALOG).find((line) => line.line === 9)!
      .data,
  ).result,
);
const RECORDED_LIMITS = record(recorded.rateLimits);
/** 录制里的重置时刻是秒（V07 与实时时钟交叉验证过）。 */
const RESETS_AT_S = 1796291405;
const RESETS_AT = RESETS_AT_S * 1000;
const T0 = RESETS_AT - 3 * 24 * 3600_000;
const SOURCE = 'openai';
const WEEK = 10080;

function clock(start = T0) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

function window(usedPercent: number, windowDurationMins: number | null, resetsAt?: number) {
  return { usedPercent, windowDurationMins, ...(resetsAt === undefined ? {} : { resetsAt }) };
}

function subscribed(rateLimits: unknown): CodexQuotaReading {
  return { subscribed: true, rateLimits };
}

/** 读取口：按调用次序交出给定的结果；`Error` 即读取失败。 */
function reader(
  ...results: (CodexQuotaReading | Error | { origin: object; reading: CodexQuotaReading })[]
) {
  const read = vi.fn(async () => {
    const next = results.length > 1 ? results.shift()! : results[0]!;
    if (next instanceof Error) {
      throw next;
    }
    return 'reading' in next ? next : { reading: next };
  });
  return read;
}

function quotaWith(read: ReturnType<typeof reader>, time = clock()) {
  return { quota: new CodexQuota({ sourceId: SOURCE, now: time.now, read }), time };
}

describe('读取：先问登录方式，只有订阅登录才读限额', () => {
  function request(account: unknown, limits: unknown = recorded) {
    return vi.fn(async (method: string) => {
      if (method === 'account/read') {
        return account as Record<string, unknown>;
      }
      if (method === 'account/rateLimits/read') {
        return limits as Record<string, unknown>;
      }
      throw new Error(`未预期的方法 ${method}`);
    });
  }

  it('订阅登录：依次 account/read、account/rateLimits/read，交回快照里的 rateLimits', async () => {
    const send = request({
      account: { type: 'chatgpt', email: null, planType: 'plus' },
      requiresOpenaiAuth: true,
    });
    await expect(readCodexQuota(send)).resolves.toEqual({
      subscribed: true,
      rateLimits: RECORDED_LIMITS,
    });
    expect(send.mock.calls.map(([method]) => method)).toEqual([
      'account/read',
      'account/rateLimits/read',
    ]);
  });

  it('API 密钥、Bedrock、Vertex 与未登录：判为非订阅，不读限额', async () => {
    for (const account of [{ type: 'apiKey' }, { type: 'amazonBedrock' }, { type: 'gcp' }, null]) {
      const send = request({ account, requiresOpenaiAuth: false });
      await expect(readCodexQuota(send)).resolves.toEqual({ subscribed: false });
      expect(send.mock.calls.map(([method]) => method)).toEqual(['account/read']);
    }
  });

  it('形状不认识：账号应答没有 account 键、限额应答没有 rateLimits，按读取失败', async () => {
    await expect(readCodexQuota(request({ requiresOpenaiAuth: true }))).rejects.toThrow();
    await expect(
      readCodexQuota(request({ account: { type: 'chatgpt' } }, { rateLimitsByLimitId: {} })),
    ).rejects.toThrow();
  });
});

describe('快照换算', () => {
  it('录制样本：primary 是 10080 分钟、已用 99 → 周剩余 1，重置秒换毫秒，带采集时刻', async () => {
    const { quota } = quotaWith(reader(subscribed(RECORDED_LIMITS)));
    await expect(quota.snapshot()).resolves.toEqual({
      sourceId: SOURCE,
      state: 'available',
      window: 'week',
      remainingPercent: 1,
      resetsAt: RESETS_AT,
      capturedAt: T0,
    });
  });

  it('用量上限恢复时刻取所有已耗尽窗口里最晚的那个；没有耗尽窗口即缺席', async () => {
    const fiveHourReset = RESETS_AT_S - 3600;
    const exhaustedShort = quotaWith(
      reader(
        subscribed({
          primary: window(100, 300, fiveHourReset),
          secondary: window(40, WEEK, RESETS_AT_S),
        }),
      ),
    ).quota;
    await exhaustedShort.snapshot();
    expect(exhaustedShort.exhaustedResetsAt()).toBe(fiveHourReset * 1000);
    const both = quotaWith(
      reader(
        subscribed({
          primary: window(100, 300, fiveHourReset),
          secondary: window(100, WEEK, RESETS_AT_S),
        }),
      ),
    ).quota;
    await both.snapshot();
    expect(both.exhaustedResetsAt()).toBe(RESETS_AT);
    const none = quotaWith(reader(subscribed({ primary: window(40, WEEK, RESETS_AT_S) }))).quota;
    await none.snapshot();
    expect(none.exhaustedResetsAt()).toBeUndefined();
  });

  it('恢复判定：读数晚于登记且没有窗口耗尽才算恢复', async () => {
    const time = clock();
    const { quota } = quotaWith(
      reader(
        subscribed({ primary: window(100, 300, 1), secondary: window(40, WEEK, RESETS_AT_S) }),
        subscribed({ primary: window(10, 300, 1), secondary: window(40, WEEK, RESETS_AT_S) }),
      ),
      time,
    );
    await quota.snapshot();
    expect(quota.recoveredSince(T0 - 1)).toBe(false);
    time.advance(CODEX_QUOTA_MIN_INTERVAL_MS);
    await quota.snapshot();
    expect([quota.recoveredSince(T0), quota.recoveredSince(time.now())]).toEqual([true, false]);
  });

  it('不预设 primary 是哪个窗口：周窗口在 secondary 时取 secondary', async () => {
    const { quota } = quotaWith(
      reader(subscribed({ primary: window(90, 300, 1), secondary: window(30, WEEK, RESETS_AT_S) })),
    );
    await expect(quota.snapshot()).resolves.toMatchObject({
      state: 'available',
      remainingPercent: 70,
      resetsAt: RESETS_AT,
    });
  });

  it('已用 → 剩余：向下取整并夹到 0–100', async () => {
    const remaining = async (used: number) => {
      const { quota } = quotaWith(reader(subscribed({ primary: window(used, WEEK) })));
      return (await quota.snapshot()).remainingPercent;
    };
    await expect(remaining(25.4)).resolves.toBe(74);
    await expect(remaining(130)).resolves.toBe(0);
    await expect(remaining(-5)).resolves.toBe(100);
  });

  it('非订阅登录、订阅但没有周窗口：不提供订阅额度', async () => {
    const other = quotaWith(reader({ subscribed: false }));
    await expect(other.quota.snapshot()).resolves.toMatchObject({ state: 'not-subscription' });
    const noWeek = quotaWith(
      reader(subscribed({ primary: window(10, 300, RESETS_AT_S), secondary: null })),
    );
    await expect(noWeek.quota.snapshot()).resolves.toMatchObject({ state: 'not-subscription' });
  });

  it('周窗口没有已用数值：按读取失败，不编数字', async () => {
    const { quota } = quotaWith(
      reader(subscribed({ primary: { windowDurationMins: WEEK, resetsAt: RESETS_AT_S } })),
    );
    await expect(quota.snapshot()).resolves.toEqual({ sourceId: SOURCE, state: 'unavailable' });
  });
});

describe('更新通知：稀疏合并', () => {
  const base = {
    limitId: 'codex',
    primary: window(40, WEEK, RESETS_AT_S),
    secondary: window(5, 300, 1),
  };

  it('只动已给字段：缺席与 null 都保留旧值，不发请求', async () => {
    const read = reader(subscribed(base));
    const { quota, time } = quotaWith(read);
    await quota.snapshot();
    time.advance(1000);
    quota.rateLimits(
      {},
      { rateLimits: { limitId: 'codex', primary: { usedPercent: 55 }, secondary: null } },
    );
    await expect(quota.snapshot()).resolves.toEqual({
      sourceId: SOURCE,
      state: 'available',
      window: 'week',
      remainingPercent: 45,
      resetsAt: RESETS_AT,
      capturedAt: T0 + 1000,
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('跨窗口不继承：同一格换成别的窗口不改周窗口；新出现的周窗口不带别的窗口的重置时刻', async () => {
    const { quota } = quotaWith(reader(subscribed(base)));
    await quota.snapshot();
    quota.rateLimits({}, { rateLimits: { primary: window(95, 300) } });
    await expect(quota.snapshot()).resolves.toMatchObject({
      remainingPercent: 60,
      resetsAt: RESETS_AT,
    });
    // 同一窗口（同时长）缺席的重置时刻保留。
    quota.rateLimits({}, { rateLimits: { primary: window(70, WEEK) } });
    await expect(quota.snapshot()).resolves.toMatchObject({
      remainingPercent: 30,
      resetsAt: RESETS_AT,
    });

    const fiveHourOnly = quotaWith(reader(subscribed({ primary: window(10, 300, RESETS_AT_S) })));
    await fiveHourOnly.quota.snapshot();
    fiveHourOnly.quota.rateLimits({}, { rateLimits: { primary: window(20, WEEK) } });
    const merged = await fiveHourOnly.quota.snapshot();
    expect(merged).toMatchObject({ state: 'available', remainingPercent: 80 });
    expect(merged.resetsAt).toBeUndefined();
  });

  it('另一个限额桶（limitId 不同）的更新不合并；还没有订阅快照时不合并', async () => {
    const { quota } = quotaWith(reader(subscribed(base)));
    await quota.snapshot();
    quota.rateLimits({}, { rateLimits: { limitId: 'other', primary: window(100, WEEK) } });
    await expect(quota.snapshot()).resolves.toMatchObject({ remainingPercent: 60 });

    const other = quotaWith(reader({ subscribed: false }));
    await other.quota.snapshot();
    other.quota.rateLimits({}, { rateLimits: { primary: window(1, WEEK) } });
    await expect(other.quota.snapshot()).resolves.toMatchObject({ state: 'not-subscription' });
  });
});

describe('有效性', () => {
  it('重置时刻已过：照实交出带重置时刻的快照，「已过期」由平台判', async () => {
    const { quota, time } = quotaWith(reader(subscribed(RECORDED_LIMITS)));
    await quota.snapshot();
    // 到期前一毫秒重读一次（同样的数据），随后 1 毫秒内不再读。
    time.advance(RESETS_AT - T0 - 1);
    await expect(quota.snapshot()).resolves.toMatchObject({ state: 'available' });
    time.advance(1);
    await expect(quota.snapshot()).resolves.toMatchObject({
      sourceId: SOURCE,
      state: 'available',
      resetsAt: RESETS_AT,
      capturedAt: RESETS_AT - 1,
    });
  });

  it('产生快照的进程代退役：尚未更新；别的代退役不影响；活着的代再推更新即恢复', async () => {
    const origin = {};
    const { quota } = quotaWith(reader({ origin, reading: subscribed(RECORDED_LIMITS) }));
    await quota.snapshot();
    quota.retired({});
    await expect(quota.snapshot()).resolves.toMatchObject({ state: 'available' });
    quota.retired(origin);
    await expect(quota.snapshot()).resolves.toMatchObject({ state: 'stale', resetsAt: RESETS_AT });
    quota.rateLimits({}, { rateLimits: { primary: { usedPercent: 98 } } });
    await expect(quota.snapshot()).resolves.toMatchObject({
      state: 'available',
      remainingPercent: 2,
    });
  });

  it('读取失败：有旧的有效值 → 尚未更新；从没成功过 → 暂不可用；上次非订阅 → 暂不可用', async () => {
    const stale = quotaWith(reader(subscribed(RECORDED_LIMITS), new Error('超时')));
    await stale.quota.snapshot();
    stale.time.advance(CODEX_QUOTA_MIN_INTERVAL_MS);
    await expect(stale.quota.snapshot()).resolves.toMatchObject({ state: 'stale', capturedAt: T0 });

    const never = quotaWith(reader(new Error('平台拒绝')));
    await expect(never.quota.snapshot()).resolves.toEqual({
      sourceId: SOURCE,
      state: 'unavailable',
    });

    const other = quotaWith(reader({ subscribed: false }, new Error('退出')));
    await other.quota.snapshot();
    other.time.advance(CODEX_QUOTA_MIN_INTERVAL_MS);
    await expect(other.quota.snapshot()).resolves.toMatchObject({ state: 'unavailable' });
  });

  it('两次主动读取至少间隔 60 秒；并发询问合并为一次', async () => {
    const read = reader(subscribed(RECORDED_LIMITS));
    const { quota, time } = quotaWith(read);
    await Promise.all([quota.snapshot(), quota.snapshot()]);
    expect(read).toHaveBeenCalledTimes(1);
    time.advance(CODEX_QUOTA_MIN_INTERVAL_MS - 1);
    await quota.snapshot();
    expect(read).toHaveBeenCalledTimes(1);
    time.advance(1);
    await quota.snapshot();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
