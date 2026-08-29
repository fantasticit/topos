/**
 * 判据 → 说给用户的那一句。
 *
 * 这一组随那七条文案从 `@topos/core` 搬过来（core 的 `health/index.ts` 自己写着
 * 「它不认识"定时任务"这个词，也不该认识」，而隔壁 `verdict.ts` 把这个词硬编进了
 * 七条用户可见文案）。断言一律落在**信息量与区分度**上，不落在文案字面
 * （`topos/no-presentation-assertion`）。
 */
import { evaluateHealth, HEALTH_REASONS, type HeartbeatRecord } from '@topos/core/health';
import { describe, expect, it } from 'vitest';

import { automationHealthDetail, automationSchedulerStatusOf } from '@/node/health.js';

const BEAT_MS = 5_000;
const TICK_MS = 30_000;

const record = (overrides: Partial<HeartbeatRecord> = {}): HeartbeatRecord => ({
  version: 1,
  pid: 4242,
  startedEpochMs: 0,
  beatEpochMs: 0,
  lastScheduledEpochMs: 0,
  supervision: 'platform',
  beatIntervalMs: BEAT_MS,
  scheduleIntervalMs: TICK_MS,
  lifecycle: 'running',
  ...overrides,
});

const judge = (
  reading: Parameters<typeof evaluateHealth>[0]['reading'],
  nowEpochMs: number,
  alive = true,
) => evaluateHealth({ reading, nowEpochMs, isProcessAlive: () => alive });

const present = (overrides: Partial<HeartbeatRecord> = {}) =>
  ({ kind: 'present', record: record(overrides) }) as const;

/** 六档判据各来一条。**走真判定**：手搓 verdict 会把"哪一档真的出得来"一起假掉。 */
const allVerdicts = () => [
  judge({ kind: 'absent' }, 0),
  judge({ kind: 'unreadable' }, 0),
  judge(present(), 1_000, false),
  judge(present({ beatEpochMs: 0, lastScheduledEpochMs: 10 ** 9 }), 10 ** 9),
  judge(present({ beatEpochMs: 10 ** 9, lastScheduledEpochMs: 0 }), 10 ** 9),
  judge(present({ beatEpochMs: 1_000, lastScheduledEpochMs: 1_000 }), 1_000),
];

describe('说给用户的那一句', () => {
  it('每一档都有话说，且各档说的不是同一句', () => {
    const verdicts = allVerdicts();

    expect([...verdicts.map((one) => one.reason)].sort()).toStrictEqual([...HEALTH_REASONS].sort());
    const said = verdicts.map(automationHealthDetail);
    expect(said.every((one) => one.length > 0)).toBe(true);
    expect(new Set(said).size).toBe(HEALTH_REASONS.length);
  });

  it('由壳按需拉起时，「健康」这一句里必须多出一段后果，不能与有平台托管时一字不差', () => {
    const at = 1_000;
    const managed = automationHealthDetail({ reason: 'healthy', supervision: 'platform' });
    const onDemand = automationHealthDetail({ reason: 'healthy', supervision: 'on-demand' });

    expect(judge(present({ beatEpochMs: at, lastScheduledEpochMs: at }), at).reason).toBe(
      'healthy',
    );
    expect(onDemand).not.toBe(managed);
    expect(onDemand.length).toBeGreaterThan(managed.length);
  });

  it('退出之后没被拉起来：平台托管与按需拉起是两种不同的下一步', () => {
    const managed = automationHealthDetail({ reason: 'exited', supervision: 'platform' });
    const onDemand = automationHealthDetail({ reason: 'exited', supervision: 'on-demand' });

    expect(managed).not.toBe(onDemand);
  });

  /**
   * **正常收场与异常退出的下一步不一样，所以说的话也必须不一样。**
   *
   * 一个说"它没在跑，重新打开应用即可"，一个说"它是自己没的，而且没有任何东西会
   * 恢复它"。两档由 core 的判定分开（`absent` / `exited`），这里守的是它们没有在
   * 翻译这一层被并回同一句。
   */
  it('正常收场与异常退出是两档，说的也不是同一句', () => {
    const closed = judge({ kind: 'present', record: record({ lifecycle: 'closed' }) }, 1, false);
    const crashed = judge({ kind: 'present', record: record({ lifecycle: 'running' }) }, 1, false);

    expect([closed.reason, crashed.reason]).toStrictEqual(['absent', 'exited']);
    expect(automationHealthDetail(closed)).not.toBe(automationHealthDetail(crashed));
  });

  it('同一档只有一句话：终局记录与文件不在说的是同一句', () => {
    const closed = judge({ kind: 'present', record: record({ lifecycle: 'closed' }) }, 1, false);

    expect(automationHealthDetail(closed)).toBe(
      automationHealthDetail(judge({ kind: 'absent' }, 1)),
    );
  });
});

describe('翻成四档：只映射，不判断', () => {
  it('三档同名同义原样过去，说明取的是同一份翻译', () => {
    for (const verdict of allVerdicts()) {
      expect(automationSchedulerStatusOf(verdict)).toEqual({
        state: verdict.state,
        detail: automationHealthDetail(verdict),
      });
    }
  });

  /**
   * **装上了探针就不许再答 `unavailable`。** 那一档的意思是"本进程压根没有后台服务
   * 这东西"，由**没有装探针**推导出来；从这里产出它会让那句推导变成一句假话。
   */
  it('一档都不落在 unavailable 上', () => {
    expect(allVerdicts().map((one) => automationSchedulerStatusOf(one).state)).not.toContain(
      'unavailable',
    );
  });
});
