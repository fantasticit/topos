/**
 * 健康判据在**桌面宿主这一侧**留下的一件事。
 *
 * 读判本身（`readHealth` 的四档映射、`evaluateHealth` 的三档）随
 * `topos-plugin-automation` design §4 下沉到了 `@topos/core/health`，用例也跟着走
 * （`topos-core/test/node/health-probe.test.ts`、`topos-core/test/health/*.test.ts`）。
 *
 * 这里仅守 **pid 判据接的是本包那一份**——core 把它列成必填参数、刻意不自带缺省，
 * 本包在 `probe.ts` 里明写一次。Automation 四档翻译与探针工厂均由插件自己持有。
 */
import { describe, expect, it } from 'vitest';

import { serializeHeartbeat, type HealthVerdict, type HeartbeatRecord } from '@topos/core/health';

import { readHealth } from '@/health/probe';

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

/**
 * **本包的读方省掉 pid 判据时用的是本包那一份**，不是 core 偷偷补的一个缺省。
 *
 * 判据落在 `EPERM` 那一支上——两条判据分岔的正是它：`process-alive.ts` 判**活着**
 * （"这个 pid 上还有进程吗"），`daemon-endpoint.ts` 判**陈旧**（"写下这份记录的还是
 * 它吗"）。接错一条不会有任何一处报错，只会让一台早就关掉应用的机器被报成"运行正常"，
 * 或者反过来。`main.ts` 与通用插件平台适配器两个调用点都只给路径与墙钟，
 * 因此这条缺省是它们唯一的依据。
 */
describe('读方接的是本包那一份 pid 判据', () => {
  const readFor = (pid: number): HealthVerdict =>
    readHealth({
      path: '/run/topos/heartbeat.json',
      nowEpochMs: 1_000,
      read: () => serializeHeartbeat(record({ pid })),
    });

  /**
   * 判据落在**它真的去问了内核**上，不落在"没报错"：`0` 与 `-1` 是
   * `process-alive.ts` 明写不许交给 `process.kill` 的两个值（前者打整个进程组、
   * 后者打一切），一份写着 `pid: 0` 的记录只能是坏数据。缺省若被换成一个常量，
   * 这三行里必有一行翻面。
   */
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

/**
 * **同一个包的两个公开面不许摆两个同名不同实现的函数。**
 *
 * `probe.ts` 从前自带一份 `isProcessAlive` 的复制（"全仓第三份同样的十行"），于是
 * `@/index.js` 与 `@/health/index.js` 各转出一个同名函数，**实现不是同一个**。
 * 调用方按 import 路径拿到不同的东西，而两份里哪天有一份改了判据，没有任何一处会报错。
 *
 * **下沉 core 之后这一条更要紧了，不是更松了**：core 那一份读方把 pid 判据列成必填，
 * 于是"本包用哪一条"这件事在 `probe.ts` 里明写着——两个公开面若各转出一份，
 * 明写的那一条就只对其中一个成立。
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
