/**
 * 判据 → 说给用户的那一句。
 *
 * 这一组随那七条文案从 `@topos/core` 搬过来（core 的 `health/index.ts` 自己写着
 * 「它不认识"定时任务"这个词，也不该认识」，而隔壁 `verdict.ts` 把这个词硬编进了
 * 七条用户可见文案）。断言一律落在**信息量与区分度**上，不落在文案字面
 * （`topos/no-presentation-assertion`）。
 */
import { evaluateHealth, type HeartbeatRecord, type SupervisionKind } from '@topos/core/health';
import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_HEALTH_REASONS,
  automationHealthDetail,
  automationSchedulerStatusOf,
} from '@/node/health.js';
import {
  SCHEDULER_SILENT,
  automationSchedulerProbeFrom,
  resolveSchedulerStatus,
  type AutomationSchedulerStatus,
} from '@/node/wiring.js';
import type { SchedulerProgressReading } from '@/node/scheduler-progress.js';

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

describe('健康判据接成插件自己的调度探针', () => {
  const freshRecord = () => ({
    version: 1 as const,
    startedEpochMs: 1_000,
    lastRoundEpochMs: 1_000,
    intervalMs: TICK_MS,
    lifecycle: 'running' as const,
  });
  const freshProgress = (): SchedulerProgressReading => ({
    kind: 'present',
    record: freshRecord(),
  });
  const probeFor = async (
    verdict: ReturnType<typeof judge>,
    progress: SchedulerProgressReading = freshProgress(),
    nowEpochMs = 1_000,
  ): Promise<AutomationSchedulerStatus> =>
    automationSchedulerProbeFrom({
      readProcessHealth: () => verdict,
      readSchedulerProgress: () => progress,
      now: () => nowEpochMs,
    })();

  it('运行、停止与不健康三档一一映射，且不会产出 unavailable', async () => {
    const states = await Promise.all(
      [
        judge(present({ beatEpochMs: 1_000, lastScheduledEpochMs: 1_000 }), 1_000),
        judge({ kind: 'absent' }, 1_000),
        judge({ kind: 'unreadable' }, 1_000),
      ].map(async (verdict) => (await probeFor(verdict)).state),
    );

    expect(states).toStrictEqual(['running', 'stopped', 'unhealthy']);
    expect(states).not.toContain('unavailable');
  });

  it('读判抛错与外层探针抛错复用同一份不健康结果', async () => {
    const inner = await automationSchedulerProbeFrom({
      readProcessHealth: () => {
        throw new Error('读盘失败');
      },
      readSchedulerProgress: freshProgress,
      now: () => 1_000,
    })();
    const outer = await resolveSchedulerStatus(() => {
      throw new Error('探针失败');
    });

    expect(inner).toBe(SCHEDULER_SILENT);
    expect(outer).toBe(SCHEDULER_SILENT);
  });

  it('调度停滞只认插件记录：core 旧字段不再左右结果', async () => {
    const now = 1_001 + 3 * TICK_MS;
    const legacyStale = judge(present({ beatEpochMs: now, lastScheduledEpochMs: 0 }), now);
    const pluginFresh: SchedulerProgressReading = {
      kind: 'present',
      record: { ...freshRecord(), lastRoundEpochMs: now },
    };
    const pluginStale: SchedulerProgressReading = {
      kind: 'present',
      record: {
        ...freshRecord(),
        lastRoundEpochMs: 0,
      },
    };

    expect((await probeFor(legacyStale, pluginFresh, now)).state).toBe('running');
    expect((await probeFor(judgeHealthy('platform'), pluginStale, now)).state).toBe('unhealthy');
  });
});

/**
 * 「只在一种宿主上存在的东西」。**名单刻意短**：它收的是那种把一句话焊死在某一种宿主上
 * 的词，不是一般的措辞偏好。多收一个就会把一次正常的改稿变成一片红。
 */
const HOST_BOUND_WORDS = ['应用', '窗口', '终端', '命令行', '桌面'] as const;

/**
 * **界面导航路径的写法**：本仓一律拿 `→` 串起来（「设置 → 诊断」）。
 *
 * 它自成一档而不是往 {@link HOST_BOUND_WORDS} 里塞「设置」：那个词在正常措辞里到处都是
 * （「尚未设置为……」就是一次完全不同的毛病），混在一起会让红的那一条说不清是哪件事。
 * 而 `→` 只有一种用途，判起来没有歧义。
 */
const UI_PATH_ARROW = '→';

/**
 * **这一层从不请用户去配置什么，所以它一句话里也不该出现「设置」。**
 *
 * 这一档与 {@link HOST_BOUND_WORDS} 判的不是同一件事，因此分开：那一档问"这句话对两个
 * 组合根都成立吗"，这一档问"这句话暗示了一个存在的开关吗"。
 *
 * 名单只有一个词，也只该有一个词。理由是它挡的那件事很窄：**指向一个不存在的动作，
 * 不止有祈使句一种写法**——「该服务尚未**设置为**随登录自动启动」没有请任何人做任何事，
 * 读起来却是"有这么一格，你还没打开它"，于是一个没有开机自启的用户去找那一格，而
 * `daemon-autostart.ts` 上三个平台的注册一个都还没实现（那个接缝上连 `enable()` 都刻意
 * 没有）。他找不到，且找不到的原因不在他身上。
 */
const SETTING_WORDS = ['设置'] as const;

/** 六档判据各来一条。**走真判定**：手搓 verdict 会把"哪一档真的出得来"一起假掉。 */
const allVerdicts = () => [
  judge({ kind: 'absent' }, 0),
  judge({ kind: 'unreadable' }, 0),
  judge(present(), 1_000, false),
  judge(present({ beatEpochMs: 0, lastScheduledEpochMs: 10 ** 9 }), 10 ** 9),
  judge(present({ beatEpochMs: 10 ** 9, lastScheduledEpochMs: 0 }), 10 ** 9),
  judge(present({ beatEpochMs: 1_000, lastScheduledEpochMs: 1_000 }), 1_000),
];

const AT = 1_000;

/*
 * ## 上面那张表**每一档都走缺省的 `supervision: 'platform'`**
 *
 * 于是「按需拉起」这一位在它里面一次都没被摆过——而本文件里两句话是由这一位分岔的
 * （健康那一档多出来的后果、退出那一档的下一步）。下面两个造子就是为这一位准备的：
 * 它们同样走真判定，只把心跳记录里的 `supervision` 换掉，由 `evaluateHealth` 自己
 * 把它带出来。
 *
 * **不许手搓 `{ reason, supervision }` 喂给 `automationHealthDetail`**（本文件头注点名
 * 的那件事）：手搓的那一对在类型上永远成立，于是"`exited` + `on-demand` 这一格真的
 * 出得来吗"这个问题被一起假掉。真判定给的是另一个答案——它必须真有一条路径走到那里。
 */
const judgeExited = (supervision: SupervisionKind) =>
  judge(present({ supervision }), AT, /* alive */ false);

const judgeHealthy = (supervision: SupervisionKind) =>
  judge(present({ supervision, beatEpochMs: AT, lastScheduledEpochMs: AT }), AT);

describe('说给用户的那一句', () => {
  it('每一档都有话说，且各档说的不是同一句', () => {
    const verdicts = allVerdicts();

    expect([...verdicts.map((one) => one.reason)].sort()).toStrictEqual(
      [...AUTOMATION_HEALTH_REASONS].sort(),
    );
    const said = verdicts.map(automationHealthDetail);
    expect(said.every((one) => one.length > 0)).toBe(true);
    expect(new Set(said).size).toBe(AUTOMATION_HEALTH_REASONS.length);
  });

  it('由壳按需拉起时，「健康」这一句里必须多出一段后果，不能与有平台托管时一字不差', () => {
    const managed = judgeHealthy('platform');
    const onDemand = judgeHealthy('on-demand');

    // 两条真的都落在 `healthy` 上，这一格才谈得上"是按需拉起那一位造成的差别"。
    expect([managed.reason, onDemand.reason]).toStrictEqual(['healthy', 'healthy']);
    expect([managed.supervision, onDemand.supervision]).toStrictEqual(['platform', 'on-demand']);
    expect(automationHealthDetail(onDemand)).not.toBe(automationHealthDetail(managed));
    expect(automationHealthDetail(onDemand).length).toBeGreaterThan(
      automationHealthDetail(managed).length,
    );
  });

  /**
   * **这一份翻译两个组合根都在引，所以它一个字都不许指定宿主。**
   *
   * `supervision` 来自 `supervisionFromArgv`，而它只认 `--supervised`——今天**没有任何一处
   * 传这一位**（三平台的自启注册都还没实现，`daemon-autostart.ts` 的 `supported` 恒 `false`），
   * 于是 `topos daemon start` 拉起来的那条**也是 `on-demand`**。命令行那一侧
   * （`automation-scheduler.ts`）引的正是这份翻译，所以这一段会原样念给一个从来没打开过
   * 桌面应用的用户听。这句话从前写着"随应用一同启动"，对那个人是假的。
   *
   * 判据落在**结构**上，不落在文案字面：按需那一档 = 健康基句 + 一段增量，而那段增量里
   * 不许出现任何指名某一种宿主的词。名单只收"只在一种宿主上存在的东西"，因此它不会随
   * 一次正常的措辞改进误红——换掉整句话都行，只要不重新把这一档焊死在某一种宿主上。
   */
  it('按需拉起那一段后果里不许指名宿主：命令行用户与桌面用户读的是同一句', () => {
    const managed = automationHealthDetail(judgeHealthy('platform'));
    const onDemand = automationHealthDetail(judgeHealthy('on-demand'));

    // 增量取得出来，下面那条断言才落在"多出来的那一段"上而不是整句。
    expect(onDemand.startsWith(managed)).toBe(true);
    const consequence = onDemand.slice(managed.length);

    expect(consequence.length).toBeGreaterThan(0);
    expect(HOST_BOUND_WORDS.filter((word) => consequence.includes(word))).toStrictEqual([]);
  });

  /**
   * **这份翻译产得出来的每一句话。**
   *
   * `allVerdicts()` 那六档一律走缺省的 `supervision: 'platform'`，而本文件里有两句由这一位
   * 分岔（健康那一档多出来的后果、退出那一档的下一步）。少这两条，下面那条普扫会**恰好
   * 漏掉两句**——而它们正是最容易被写成"打开应用"的两句。
   */
  const everySaying = (): readonly string[] =>
    [...allVerdicts(), judgeHealthy('on-demand'), judgeExited('on-demand')].map(
      automationHealthDetail,
    );

  /**
   * **上面那条只扫了按需那一档多出来的一小段，而毛病在别的档上。**
   *
   * 它立起来之后，同一个文件里仍然剩着三处把用户往桌面界面上指的话：`absent` /
   * `unreadable` / 退出两支共用的「请重新打开应用以启动后台服务。」、`beat-stale` 与
   * `schedule-stale` 的「请退出并重新打开应用以恢复后台服务。」，外加四档共用的那条
   * 界面路径「设置 → 诊断」。命令行那一侧（`automation-scheduler.ts` → `topos daemon
   * status` / `topos automation list`）把它们原样念给一个从来没打开过桌面界面的人听。
   *
   * 这三处不是三个疏忽，是同一条规矩连改三轮都没人想起来去扫别的档。**所以这条扫全部
   * 八句**（六档，加上由托管方式分岔的那两句），不再逐档补。
   */
  it('每一句都不许焊在某一种宿主上：两个组合根引的是同一份', () => {
    const stuck = everySaying().filter(
      (said) =>
        said.includes(UI_PATH_ARROW) || HOST_BOUND_WORDS.some((word) => said.includes(word)),
    );

    expect(stuck).toStrictEqual([]);
  });

  /**
   * **一个不存在的开关，否定着提也不行。**
   *
   * 判据与上面那条分开的理由写在 {@link SETTING_WORDS} 上：那条问的是"这句话对两个组合根
   * 都成立吗"，这条问的是"这句话暗示了一个存在的开关吗"。合在一起的话，红的那一条说不清
   * 是哪件事，而这两件事的修法完全不同。
   */
  it('每一句都不许暗示有一个开关可以配：本产品今天没有开机自启注册', () => {
    const implied = everySaying().filter((said) =>
      SETTING_WORDS.some((word) => said.includes(word)),
    );

    expect(implied).toStrictEqual([]);
  });

  /**
   * 两串字里**最长的那一段共同文字**。
   *
   * `reduce` 起来求多串的共同段：结果一定是每一串都含着的一段，长度未必是理论最长
   * （两串两串地收窄是贪心的），而下面要的只是"够长到不可能是巧合"，所以够用。
   */
  function sharedRun(a: string, b: string): string {
    let best = '';
    for (let at = 0; at < a.length; at += 1) {
      for (let len = best.length + 1; at + len <= a.length; len += 1) {
        const piece = a.slice(at, at + len);
        if (!b.includes(piece)) {
          break;
        }
        best = piece;
      }
    }
    return best;
  }

  /**
   * **拿掉指路之后，每一档仍然要说得出"要发生什么它才会好"。**
   *
   * 上面那条只管"别指名宿主"，而满足它最省事的办法是把那半句整个删掉——于是用户读到
   * 一句纯粹的坏消息，`rules/user-facing-copy.md` 那条判据（读完知不知道下一步该做什么）
   * 当场塌掉，而没有任何一处会红。这条守的就是那个方向。
   *
   * **判的是"六档共用同一句"，不是那句话怎么写**：本文件头注第三段记着，`SCHEDULER_SILENT`
   * 被抄成两份之后前半句逐字相同、后半句分叉，而用户读到哪一句取决于是哪一层先答不上来。
   * 所以这里求六句的共同段，措辞怎么改都不影响它，**只要六档还共用同一句**。
   *
   * 门槛取 12 个字：共同段真被删掉时，剩下的巧合只有「后台服务」「定时任务」这一类四字词
   * （`absent` 那一档不带诊断那句尾巴，所以尾巴也当不了这个共同段）。
   */
  it('六档「服务不正常」共用同一句「要发生什么才恢复」，一档都不许只剩坏消息', () => {
    const broken = [
      ...allVerdicts().filter((one) => one.reason !== 'healthy'),
      judgeExited('on-demand'),
    ];

    // 先确认真的凑齐了六条：退化成一条时 `reduce` 原样返回它，那时门槛恒过。
    expect([...broken.map((one) => one.reason)].sort()).toStrictEqual(
      [...AUTOMATION_HEALTH_REASONS.filter((one) => one !== 'healthy'), 'exited'].sort(),
    );
    const shared = broken.map(automationHealthDetail).reduce((a, b) => sharedRun(a, b));

    expect(shared.length).toBeGreaterThanOrEqual(12);
  });

  /**
   * **两条 verdict 都是判出来的，不是搭出来的。**
   *
   * 搬家时这一条曾改成手搓 `{ reason: 'exited', supervision: 'on-demand' }` 直接喂进翻译
   * 层——那正是本文件头注点名禁止的那件事。手搓的那一对在类型上恒成立，于是这条用例
   * 变成了"翻译层对这一对入参返回两句不同的话"，而**「`exited` + `on-demand` 这一格真
   * 的走得到吗」被一起假掉**：`allVerdicts()` 里那条 `exited` 走的是缺省的
   * `supervision: 'platform'`，全文件没有第二处摆过这一位。
   *
   * 真判定回答的是另一个问题：盘上一份写着"我还在运行"、`supervision: 'on-demand'` 的
   * 心跳，加上一次"这个 pid 不在了"的探测，`evaluateHealth` 真的会把这一对交出来。
   */
  it('退出之后没被拉起来：平台托管与按需拉起是两种不同的下一步', () => {
    const managed = judgeExited('platform');
    const onDemand = judgeExited('on-demand');

    const managedText = automationHealthDetail(managed);
    const onDemandText = automationHealthDetail(onDemand);

    expect([managed.reason, onDemand.reason]).toStrictEqual(['exited', 'exited']);
    expect([managed.supervision, onDemand.supervision]).toStrictEqual(['platform', 'on-demand']);
    /*
     * **判据要有方向，`not.toBe` 没有。** 把实现里那两支互换（`=== 'platform'` 改成
     * `!==`），平台托管的用户读到"尚未提供随登录自动启动"、按需的用户读到"系统的
     * 自动重启未能将其恢复"——两条下一步双双错给对方，而两串字符串仍然不同，
     * `not.toBe` 照绿。这条用例的名字说的是"两种**不同的下一步**"，那就得问清哪一句
     * 归哪一档。
     *
     * 钉的是**两个现实机制各自的名字**，不是措辞：平台那一档的事实是"系统试过了、
     * 没成功"，按需那一档的事实是"根本没有东西会去拉它"。句子怎么润色都行，
     * 这两件事不能换主人。
     */
    /*
     * `随登录` 是这两句里唯一无歧义属于按需那一档的词。**不要把 `自动启动` 放进来**：
     * 它描述平台机制同样自然（launchd 的 `KeepAlive`、systemd 的 `Restart` 字面上就是
     * 自动启动），于是把平台那支润色成「系统的**自动启动**未能将其恢复」会让 `crossed`
     * 变真——一次完全正确的改动被判红，而那正是让人干脆把用例删掉的失败方式。
     */
    const saysSystemTried = (text: string): boolean => /自动重启|重新拉起/.test(text);
    const saysNoAutostart = (text: string): boolean => /随登录/.test(text);

    expect({
      managed: saysSystemTried(managedText),
      onDemand: saysNoAutostart(onDemandText),
      crossed: saysNoAutostart(managedText) || saysSystemTried(onDemandText),
    }).toEqual({ managed: true, onDemand: true, crossed: false });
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
