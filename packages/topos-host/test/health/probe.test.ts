import { describe, expect, it } from 'vitest';

import { serializeHeartbeat, type HealthVerdict, type HeartbeatRecord } from '@topos/core/health';

import { readHealth } from '@/health/probe';

const record = (overrides: Partial<HeartbeatRecord> = {}): HeartbeatRecord => ({
  version: 1,
  pid: 4242,
  startedEpochMs: 0,
  beatEpochMs: 1_000,
  lastScheduledEpochMs: 1_000,
  supervision: 'platform',
  beatIntervalMs: 5_000,
  scheduleIntervalMs: 30_000,
  lifecycle: 'running',
  ...overrides,
});

describe('读方接的是本包那一份 pid 判据', () => {
  const readFor = (pid: number): HealthVerdict =>
    readHealth({
      path: '/run/topos/heartbeat.json',
      nowEpochMs: 1_000,
      read: () => serializeHeartbeat(record({ pid })),
    });

  it('不给 isProcessAlive 时真去探一次内核：自己的进程号算活着，坏进程号不算', () => {
    expect([readFor(process.pid).reason, readFor(0).reason, readFor(-1).reason]).toStrictEqual([
      'healthy',
      'exited',
      'exited',
    ]);
  });

  it('给了就用给的那条，不被缺省盖掉', () => {
    const verdict = readHealth({
      path: '/run/topos/heartbeat.json',
      nowEpochMs: 1_000,
      isProcessAlive: () => false,
      read: () => serializeHeartbeat(record({ pid: process.pid })),
    });

    expect(verdict.reason).toBe('exited');
  });
});

describe('存活探测只有一份实现', () => {
  it('两个公开面转出去的是同一个函数', async () => {
    const [fromRoot, fromHealth] = await Promise.all([
      import('@/index.js'),
      import('@/health/index.js'),
    ]);

    expect(fromHealth.isProcessAlive).toBe(fromRoot.isProcessAlive);
  });

  it('端点记录那一侧的判据方向相反，且必须保持相反', async () => {
    const { isProcessAlive } = await import('@/process-alive.js');
    const permDenied = (): never => {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    };

    expect(isProcessAlive(4_321, permDenied)).toBe(true);
  });
});
