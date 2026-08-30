/**
 * 健康判据在**桌面宿主这一侧**留下的那两件事。
 *
 * 读判本身（`readHealth` 的四档映射、`evaluateHealth` 的三档）随
 * `topos-plugin-automation` design §4 下沉到了 `@topos/core/health`，用例也跟着走
 * （`topos-core/test/node/health-probe.test.ts`、`topos-core/test/health/*.test.ts`）。
 *
 * 这里守的是本包独有的两件：
 *
 *  1. **pid 判据接的是本包那一份**——core 把它列成必填参数、刻意不自带缺省，
 *     本包在 `probe.ts` 里明写一次；
 *  2. **翻成「定时任务」那一侧的四档**——多出来的 `unavailable` 是宿主自己的词汇。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  evaluateHealth,
  serializeHeartbeat,
  type HealthVerdict,
  type HeartbeatRecord,
} from '@topos/core/health';

import {
  resolveSchedulerStatus,
  type AutomationSchedulerStatus,
} from '@topos/plugin-automation/node';
import { automationSchedulerProbeFrom, readHealth } from '@/health/probe';

/**
 * 插件包那份翻译的**替身，而且原样转调真件**。
 *
 * 判据要的是"本包确实问了它"，不是"本包答出来的话与它一致"——后者一份逐字复制的
 * 本地副本照样满足，而"抄两份的东西不会被改两份"正是这次搬家的全部动机。
 */
const spied = vi.hoisted(() => ({ translate: vi.fn() }));

vi.mock('@topos/plugin-automation/node', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@topos/plugin-automation/node')>();
  spied.translate.mockImplementation(actual.automationSchedulerStatusOf);
  return { ...actual, automationSchedulerStatusOf: spied.translate };
});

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

/**
 * **本包的读方省掉 pid 判据时用的是本包那一份**，不是 core 偷偷补的一个缺省。
 *
 * 判据落在 `EPERM` 那一支上——两条判据分岔的正是它：`process-alive.ts` 判**活着**
 * （"这个 pid 上还有进程吗"），`daemon-endpoint.ts` 判**陈旧**（"写下这份记录的还是
 * 它吗"）。接错一条不会有任何一处报错，只会让一台早就关掉应用的机器被报成"运行正常"，
 * 或者反过来。`main.ts` 与 `diagnostics/bundle.ts` 两个调用点都只给路径与墙钟，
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

describe('接成「定时任务」那一侧的探针', () => {
  const probeFor = async (verdict: HealthVerdict): Promise<AutomationSchedulerStatus> =>
    automationSchedulerProbeFrom(() => verdict)();

  /**
   * **说明取的是插件包那一份翻译，本包不另写一句。**
   *
   * 判据里已经没有句子了（`HealthVerdict` 只交 `reason` 与 `supervision`）——
   * 那七条文案硬编着"定时任务"这个词，而 core 不认识它。翻译住在
   * `@topos/plugin-automation`，两个组合根引同一份。
   *
   * **判据落在"确实去问了那一份"上，不落在"答出来的话与那一份一致"上。** 后者是
   * 这条用例从前的写法（`toStrictEqual({ …, detail: automationHealthDetail(verdict) })`），
   * 而它**杀不死一份逐字复制的本地副本**——抄回本包一份同样的 `switch`，两边算出来的
   * 字符串逐字相同，这条照绿。而"抄两份的东西不会被改两份"正是这次搬家的全部动机：
   * `SCHEDULER_SILENT` 已经这么分叉过一次，前半句逐字相同、后半句变成了两种说法。
   *
   * 于是这里断三件：三档确实一一对上（行为）、那三次翻译**确实是问插件包要的**
   * （调用），以及交出去的就是它交回来的**那一个对象**（同一性）。
   */
  it('三档一一对上，且那三句话是问插件包要的，不是本包抄了一份', async () => {
    const verdicts = [
      verdictOf({ kind: 'present', record: record() }),
      verdictOf({ kind: 'absent' }),
      verdictOf({ kind: 'unreadable' }),
    ];
    spied.translate.mockClear();

    const got: AutomationSchedulerStatus[] = [];
    for (const verdict of verdicts) {
      got.push(await probeFor(verdict));
    }

    expect(got.map((one) => one.state)).toEqual(['running', 'stopped', 'unhealthy']);
    expect(spied.translate.mock.calls.map(([verdict]) => verdict)).toEqual(verdicts);
    expect(got.map((one, index) => one === spied.translate.mock.results[index]?.value)).toEqual([
      true,
      true,
      true,
    ]);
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
