import { describe, expect, it } from 'vitest';

import type { HeartbeatRecord } from '@/health/record';
import {
  HEALTH_REASONS,
  MISSED_BEATS_BEFORE_STALE,
  MISSED_TICKS_BEFORE_STALE,
  evaluateHealth,
  type HeartbeatReading,
} from '@/health/verdict';

const BEAT_MS = 5_000;
const TICK_MS = 30_000;
const PID = 4242;

const record = (overrides: Partial<HeartbeatRecord> = {}): HeartbeatRecord => ({
  version: 1,
  pid: PID,
  startedEpochMs: 0,
  beatEpochMs: 0,
  lastScheduledEpochMs: 0,
  supervision: 'platform',
  beatIntervalMs: BEAT_MS,
  scheduleIntervalMs: TICK_MS,
  ...overrides,
});

const present = (overrides: Partial<HeartbeatRecord> = {}): HeartbeatReading => ({
  kind: 'present',
  record: record(overrides),
});

const judge = (reading: HeartbeatReading, nowEpochMs: number, alive = true) =>
  evaluateHealth({ reading, nowEpochMs, isProcessAlive: () => alive });

describe('健康判据', () => {
  it('没有心跳文件 = 没在跑', () => {
    const verdict = judge({ kind: 'absent' }, 1_000);
    expect(verdict.state).toBe('stopped');
    expect(verdict.reason).toBe('absent');
    expect(verdict.pid).toBeNull();
    expect(verdict.lastScheduledEpochMs).toBeNull();
  });

  it('心跳还在但进程没了 = 没在跑，且带出 pid 供排障', () => {
    const verdict = judge(present({ beatEpochMs: 900 }), 1_000, false);
    expect(verdict.state).toBe('stopped');
    expect(verdict.reason).toBe('exited');
    expect(verdict.pid).toBe(PID);
  });

  it('心跳读不懂 = 不健康，**不是**没在跑', () => {
    const verdict = judge({ kind: 'unreadable' }, 1_000);
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('unreadable');
  });

  it('心跳新、调度新 = 在跑且健康', () => {
    const verdict = judge(present({ beatEpochMs: 1_000, lastScheduledEpochMs: 1_000 }), 1_000);
    expect(verdict.state).toBe('running');
    expect(verdict.reason).toBe('healthy');
    expect(verdict.lastScheduledEpochMs).toBe(1_000);
  });

  it('进程活着但心跳停了 = 不健康', () => {
    const now = BEAT_MS * MISSED_BEATS_BEFORE_STALE + 1;
    const verdict = judge(present({ beatEpochMs: 0, lastScheduledEpochMs: now }), now);
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('beat-stale');
  });

  it('卡死但活着：心跳照拍、调度不再推进 = 不健康（本块的现场）', () => {
    const now = TICK_MS * MISSED_TICKS_BEFORE_STALE + 1;
    const verdict = judge(present({ beatEpochMs: now, lastScheduledEpochMs: 0 }), now);
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('schedule-stale');
    // 判成不健康之后还要说得出「上一次真的跑成是什么时候」，否则用户无从判断损失。
    expect(verdict.lastScheduledEpochMs).toBe(0);
  });

  it('从未成功调度过：基线是进程起来的时刻，超过窗口同样不健康', () => {
    const now = TICK_MS * MISSED_TICKS_BEFORE_STALE + 1;
    const verdict = judge(
      present({ startedEpochMs: 0, beatEpochMs: now, lastScheduledEpochMs: null }),
      now,
    );
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('schedule-stale');
    expect(verdict.lastScheduledEpochMs).toBeNull();
  });

  it('刚起来、还没轮到第一次调度：仍算健康', () => {
    const now = TICK_MS;
    const verdict = judge(
      present({ startedEpochMs: 0, beatEpochMs: now, lastScheduledEpochMs: null }),
      now,
    );
    expect(verdict.state).toBe('running');
    expect(verdict.reason).toBe('healthy');
  });

  it('陈旧的边界是「超过」不是「达到」', () => {
    const edge = TICK_MS * MISSED_TICKS_BEFORE_STALE;
    const atEdge = judge(present({ beatEpochMs: edge, lastScheduledEpochMs: 0 }), edge);
    const pastEdge = judge(present({ beatEpochMs: edge + 1, lastScheduledEpochMs: 0 }), edge + 1);
    expect(atEdge.reason).toBe('healthy');
    expect(pastEdge.reason).toBe('schedule-stale');
  });

  it('陈旧窗口来自心跳文件自己带的间隔，不是判定方写死的常量', () => {
    const now = 10_000;
    const wide = judge(
      present({ beatEpochMs: now, lastScheduledEpochMs: 0, scheduleIntervalMs: 3_600_000 }),
      now,
    );
    const narrow = judge(
      present({ beatEpochMs: now, lastScheduledEpochMs: 0, scheduleIntervalMs: 1_000 }),
      now,
    );
    expect(wide.reason).toBe('healthy');
    expect(narrow.reason).toBe('schedule-stale');
  });

  it('只有 healthy 这一档才判成在跑', () => {
    const readings: readonly HeartbeatReading[] = [
      { kind: 'absent' },
      { kind: 'unreadable' },
      present({ beatEpochMs: 0, lastScheduledEpochMs: 0 }),
      present({ beatEpochMs: 10 ** 9, lastScheduledEpochMs: 0 }),
    ];
    const states = readings.map((reading) => judge(reading, 10 ** 9).state);
    expect(states).toStrictEqual(['stopped', 'unhealthy', 'unhealthy', 'unhealthy']);
  });
});

describe('说给用户的那一句', () => {
  const allVerdicts = () => [
    judge({ kind: 'absent' }, 0),
    judge({ kind: 'unreadable' }, 0),
    judge(present(), 1_000, false),
    judge(present({ beatEpochMs: 0, lastScheduledEpochMs: 10 ** 9 }), 10 ** 9),
    judge(present({ beatEpochMs: 10 ** 9, lastScheduledEpochMs: 0 }), 10 ** 9),
    judge(present({ beatEpochMs: 1_000, lastScheduledEpochMs: 1_000 }), 1_000),
  ];

  it('每一档都有话说，且各档说的不是同一句', () => {
    const verdicts = allVerdicts();
    expect([...verdicts.map((v) => v.reason)].sort()).toStrictEqual([...HEALTH_REASONS].sort());
    expect(verdicts.every((v) => v.detail.length > 0)).toBe(true);
    expect(new Set(verdicts.map((v) => v.detail)).size).toBe(HEALTH_REASONS.length);
  });

  it('由壳按需拉起时，「健康」这一句里必须多出一段后果，不能与有平台托管时一字不差', () => {
    const at = 1_000;
    const managed = judge(
      present({ beatEpochMs: at, lastScheduledEpochMs: at, supervision: 'platform' }),
      at,
    );
    const onDemand = judge(
      present({ beatEpochMs: at, lastScheduledEpochMs: at, supervision: 'on-demand' }),
      at,
    );
    expect(managed.state).toBe('running');
    expect(onDemand.state).toBe('running');
    expect(onDemand.supervision).toBe('on-demand');
    expect(onDemand.detail).not.toBe(managed.detail);
    expect(onDemand.detail.length).toBeGreaterThan(managed.detail.length);
  });

  it('退出之后没被拉起来：平台托管与按需拉起是两种不同的下一步', () => {
    const managed = judge(
      { kind: 'present', record: record({ supervision: 'platform' }) },
      1,
      false,
    );
    const onDemand = judge(
      { kind: 'present', record: record({ supervision: 'on-demand' }) },
      1,
      false,
    );
    expect(managed.reason).toBe('exited');
    expect(onDemand.reason).toBe('exited');
    expect(managed.detail).not.toBe(onDemand.detail);
  });

  it('读不出心跳时监管方式是「不知道」，不许猜成已有平台托管', () => {
    expect(judge({ kind: 'unreadable' }, 0).supervision).toBe('unknown');
    expect(judge({ kind: 'absent' }, 0).supervision).toBe('unknown');
  });
});
