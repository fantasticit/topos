/**
 * 从盘上读一次心跳、判一次——**两个组合根共用的那一份读法**。
 *
 * 这一组随 `readHealth` 从 `@topos/host` 下沉过来（`topos-plugin-automation` design §4）。
 * 守的东西一个字没变，最要紧的仍是那条**方向性**约束：读盘出的任何岔子都往
 * `unhealthy` 落，没有一条路通向 `running`，也没有一条路把"读不动"冒充成"没在跑"。
 *
 * 新增一条：`isProcessAlive` 是**必填**的。core 刻意不自带缺省——本仓有两条方向相反、
 * 各自都对的 pid 判据（`EPERM` 算活着 / 算陈旧），挑一条当缺省就是替调用方选边。
 * 这件事守在类型上，因此这里守的是它的另一面：判定真的经过了注入的那一条。
 */
import { describe, expect, it } from 'vitest';

import { serializeHeartbeat, type HeartbeatRecord } from '@/health/record';
import { readHealth } from '@/node/health-probe';

const BEAT_MS = 5_000;
const TICK_MS = 30_000;
const HEARTBEAT_FILE = '/run/topos/heartbeat.json';

const record = (overrides: Partial<HeartbeatRecord> = {}): HeartbeatRecord => ({
  version: 1,
  pid: 4242,
  startedEpochMs: 0,
  beatEpochMs: 1_000,
  lastScheduledEpochMs: 1_000,
  supervision: 'platform',
  beatIntervalMs: BEAT_MS,
  scheduleIntervalMs: TICK_MS,
  lifecycle: 'running',
  ...overrides,
});

describe('从盘上读一次健康状况', () => {
  it('文件不在 = 没在跑', () => {
    const verdict = readHealth({
      path: HEARTBEAT_FILE,
      nowEpochMs: 1_000,
      isProcessAlive: () => true,
      read: () => undefined,
    });
    expect(verdict.state).toBe('stopped');
    expect(verdict.reason).toBe('absent');
  });

  it('文件在但读不懂 = 不健康', () => {
    const verdict = readHealth({
      path: HEARTBEAT_FILE,
      nowEpochMs: 1_000,
      isProcessAlive: () => true,
      read: () => '这不是 JSON',
    });
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('unreadable');
  });

  it('读盘本身抛错也只是「读不懂」，绝不冒充「没在跑」', () => {
    const verdict = readHealth({
      path: HEARTBEAT_FILE,
      nowEpochMs: 1_000,
      isProcessAlive: () => true,
      read: () => {
        throw new Error('EACCES');
      },
    });
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('unreadable');
  });

  it('文件在、进程在、心跳新 = 在跑', () => {
    const verdict = readHealth({
      path: HEARTBEAT_FILE,
      nowEpochMs: 1_000,
      isProcessAlive: (pid) => pid === 4242,
      read: () => serializeHeartbeat(record()),
    });
    expect(verdict.state).toBe('running');
    expect(verdict.pid).toBe(4242);
  });

  it('整条读判路径不经被判的那个进程：读文件 + 探 pid，两样都不用它答话', () => {
    const asked: string[] = [];
    const verdict = readHealth({
      path: HEARTBEAT_FILE,
      nowEpochMs: TICK_MS * 10,
      isProcessAlive: (pid) => {
        asked.push(`pid:${pid}`);
        return true;
      },
      read: (path) => {
        asked.push(`read:${path}`);
        return serializeHeartbeat(record({ beatEpochMs: TICK_MS * 10 }));
      },
    });
    expect(asked).toStrictEqual([`read:${HEARTBEAT_FILE}`, 'pid:4242']);
    expect(verdict.reason).toBe('schedule-stale');
  });

  /**
   * **注入的那条 pid 判据真的被用上了**，不是收下之后走一条自带的。
   *
   * core 在这件事上一条判据都不自带（理由见 `ReadHealthOptions.isProcessAlive`）。
   * 若哪天有人往这里补一个缺省，最省事的写法恰好是"没给才用自带那份"——而那种写法
   * 一旦把条件写反，两个组合根各自明写的选择会被静默换掉，且没有任何一处报错。
   */
  it('pid 判据一律走注入的那条：同一份记录，答案跟着它翻面', () => {
    const options = {
      path: HEARTBEAT_FILE,
      nowEpochMs: 1_000,
      read: () => serializeHeartbeat(record()),
    };
    const alive = readHealth({ ...options, isProcessAlive: () => true });
    const dead = readHealth({ ...options, isProcessAlive: () => false });

    expect([alive.reason, dead.reason]).toStrictEqual(['healthy', 'exited']);
  });
});
