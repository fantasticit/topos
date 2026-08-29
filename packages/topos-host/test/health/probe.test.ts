import { describe, expect, it } from 'vitest';

import { resolveSchedulerStatus, type AutomationSchedulerStatus } from '@/automation/wiring';
import { serializeHeartbeat, type HeartbeatRecord } from '@/health/record';
import { automationSchedulerProbeFrom, readHealth } from '@/health/probe';
import { evaluateHealth, type HealthVerdict } from '@/health/verdict';

const BEAT_MS = 5_000;
const TICK_MS = 30_000;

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

const verdictOf = (
  reading: Parameters<typeof evaluateHealth>[0]['reading'],
  nowEpochMs = 1_000,
  alive = true,
): HealthVerdict => evaluateHealth({ reading, nowEpochMs, isProcessAlive: () => alive });

describe('从盘上读一次健康状况', () => {
  it('文件不在 = 没在跑', () => {
    const verdict = readHealth({
      path: '/run/topos/heartbeat.json',
      nowEpochMs: 1_000,
      isProcessAlive: () => true,
      read: () => undefined,
    });
    expect(verdict.state).toBe('stopped');
    expect(verdict.reason).toBe('absent');
  });

  it('文件在但读不懂 = 不健康', () => {
    const verdict = readHealth({
      path: '/run/topos/heartbeat.json',
      nowEpochMs: 1_000,
      isProcessAlive: () => true,
      read: () => '这不是 JSON',
    });
    expect(verdict.state).toBe('unhealthy');
    expect(verdict.reason).toBe('unreadable');
  });

  it('读盘本身抛错也只是「读不懂」，绝不冒充「没在跑」', () => {
    const verdict = readHealth({
      path: '/run/topos/heartbeat.json',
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
      path: '/run/topos/heartbeat.json',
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
      path: '/run/topos/heartbeat.json',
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
    expect(asked).toStrictEqual(['read:/run/topos/heartbeat.json', 'pid:4242']);
    expect(verdict.reason).toBe('schedule-stale');
  });
});

describe('接成「定时任务」那一侧的探针', () => {
  const probeFor = async (verdict: HealthVerdict): Promise<AutomationSchedulerStatus> =>
    automationSchedulerProbeFrom(() => verdict)();

  it('三档一一对上，理由那句话原样带过去', async () => {
    const running = verdictOf({ kind: 'present', record: record() });
    const stopped = verdictOf({ kind: 'absent' });
    const unhealthy = verdictOf({ kind: 'unreadable' });
    expect(await probeFor(running)).toStrictEqual({ state: 'running', detail: running.detail });
    expect(await probeFor(stopped)).toStrictEqual({ state: 'stopped', detail: stopped.detail });
    expect(await probeFor(unhealthy)).toStrictEqual({
      state: 'unhealthy',
      detail: unhealthy.detail,
    });
  });

  it('「卡死但活着」到了这一侧仍然是 unhealthy，不许退化成 stopped 或 running', async () => {
    const wedged = verdictOf(
      { kind: 'present', record: record({ beatEpochMs: TICK_MS * 10, lastScheduledEpochMs: 0 }) },
      TICK_MS * 10,
    );
    const status = await probeFor(wedged);
    expect(status.state).toBe('unhealthy');
  });

  it('探针永远答不出 unavailable——那一档的意思是「本进程没有这东西」', async () => {
    const states = await Promise.all(
      [
        verdictOf({ kind: 'absent' }),
        verdictOf({ kind: 'unreadable' }),
        verdictOf({ kind: 'present', record: record() }, 1_000, false),
        verdictOf({ kind: 'present', record: record() }),
      ].map(async (verdict) => (await probeFor(verdict)).state),
    );
    expect(states).toStrictEqual(['stopped', 'unhealthy', 'stopped', 'running']);
  });

  it('读判过程抛错时落在 unhealthy，不落回 running', async () => {
    const status = await automationSchedulerProbeFrom(() => {
      throw new Error('读盘炸了');
    })();
    expect(status.state).toBe('unhealthy');
    expect(status.detail.length).toBeGreaterThan(0);
  });

  /**
   * **「答不上来」那一句只有一份。**
   *
   * 两层保险各抄一份的后果已经现形过：前半句逐字相同，后半句分叉成「请重启应用」与
   * 「请退出并重新打开应用」两种说法，而用户读到哪一种取决于是哪一层先答不上来。
   *
   * 判据落在**同一性**上（两处是同一个对象），不落在文案上——措辞该改的时候只需改
   * 一处，而这条用例仍然成立；真被人抄回去两份，它当场红。
   */
  it('两层保险读的是同一个常量，不是两份逐字相同的副本', async () => {
    const fromInner = await automationSchedulerProbeFrom(() => {
      throw new Error('读盘炸了');
    })();
    const fromOuter = await resolveSchedulerStatus(() => {
      throw new Error('探针自己炸了');
    });

    expect(fromInner).toBe(fromOuter);
  });
});

/**
 * **同一个包的两个公开面不许摆两个同名不同实现的函数。**
 *
 * `probe.ts` 从前自带一份 `isProcessAlive` 的复制（"全仓第三份同样的十行"），于是
 * `@/index.js` 与 `@/health/index.js` 各转出一个同名函数，**实现不是同一个**。
 * 调用方按 import 路径拿到不同的东西，而两份里哪天有一份改了判据，没有任何一处会报错。
 */
describe('存活探测只有一份实现', () => {
  it('两个公开面转出去的是同一个函数', async () => {
    const [fromRoot, fromHealth] = await Promise.all([
      import('@/index.js'),
      import('@/health/index.js'),
    ]);

    expect(fromHealth.isProcessAlive).toBe(fromRoot.isProcessAlive);
  });

  /**
   * **`daemon-endpoint.ts` 那一份不在收编范围内，而这一条钉住这件事。**
   *
   * 它把 `EPERM` 判成**陈旧**，共享的这一份判成**活着**。两者问的是不同的问题：
   * "这个 pid 上还有进程吗" vs "写下这份端点记录的还是它吗"——pid 归了别的用户，
   * 恰恰说明我们那个后台服务早就不在了。方向相反是对的，合并会让其中一处无声地反过来。
   */
  it('端点记录那一侧的判据方向相反，且必须保持相反', async () => {
    const { isProcessAlive } = await import('@/process-alive.js');
    const permDenied = (): never => {
      throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    };

    // 共享那一份：`EPERM` = 有这个进程，只是不归本用户管 → 活着。
    expect(isProcessAlive(4_321, permDenied)).toBe(true);
  });
});
