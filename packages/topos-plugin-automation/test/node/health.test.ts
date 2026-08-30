/**
 * 判据 → 说给用户的那一句。
 *
 * 这一组随那七条文案从 `@topos/core` 搬过来（core 的 `health/index.ts` 自己写着
 * 「它不认识"定时任务"这个词，也不该认识」，而隔壁 `verdict.ts` 把这个词硬编进了
 * 七条用户可见文案）。断言一律落在**信息量与区分度**上，不落在文案字面
 * （`topos/no-presentation-assertion`）。
 */
import {
  evaluateHealth,
  HEALTH_REASONS,
  type HeartbeatRecord,
  type SupervisionKind,
} from '@topos/core/health';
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

/**
 * 「只在一种宿主上存在的东西」。**名单刻意短**：它收的是那种把一句话焊死在某一种宿主上
 * 的词，不是一般的措辞偏好。多收一个就会把一次正常的改稿变成一片红。
 */
const HOST_BOUND_WORDS = ['应用', '窗口', '终端', '命令行', '桌面'] as const;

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

    expect([...verdicts.map((one) => one.reason)].sort()).toStrictEqual([...HEALTH_REASONS].sort());
    const said = verdicts.map(automationHealthDetail);
    expect(said.every((one) => one.length > 0)).toBe(true);
    expect(new Set(said).size).toBe(HEALTH_REASONS.length);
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
     * `!==`），平台托管的用户读到"尚未设置为随登录自动启动"、按需的用户读到"系统的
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
