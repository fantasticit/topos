/**
 * 任务文档的解析与落盘形态：**一份任意的 JSON ⇄ 一条 `AutomationTask`**。
 *
 * ## 这份用例为什么现在才有
 *
 * `task-doc.ts` 472 行，此前**没有一条独立用例**——它只被 `store.test.ts` 间接覆盖，
 * 而那一份走的是真读写，验的是"盘上那份东西长什么样"。两者要守的不是同一件事：
 * 这里要守的是**边界本身**，包括那些走不到盘上的取值。
 *
 * ## 主线：上下界与 `schedule.ts` 是同一组数
 *
 * 文件头那条裁决写着「校验的边界与 `schedule.ts` 的 `assertValidTask` 逐条对齐，
 * 且只会更严不会更松」。松一格就会出现**存得进去、然后每个 tick 都在离用户最远那
 * 一层抛错**的任务；严一格则是界面上存不进一条调度层本来跑得起来的任务。
 *
 * 于是本文件的核心是一条**双向**断言：同一个取值，两层要么都收要么都拒。它不是
 * "各自测一遍"——各自测一遍的两组数可以各自正确、彼此不同，而那正是这条裁决要防的。
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_AUTOMATION_GRACE_SECONDS,
  MAX_AUTOMATION_GRACE_SECONDS,
  documentOf,
  evaluateSchedule,
  invalidTask,
  isAutomationError,
  parseRun,
  parseTask,
  taskFrom,
  taskIdOf,
  type AutomationTask,
} from '@/index.js';

const TZ = 'Asia/Shanghai';
/** 组合根注入的缺省时区。**与任务自己那一格刻意不同**，好看出补的是哪一个。 */
const FALLBACK_TZ = 'UTC';
const KEY = 'users/local/automation/tasks/daily-report.json';
const T0 = 1_788_224_400_000;

/** 一份**只有必填格**的文档正文：缺省全部由解析层补。 */
const MINIMAL: Record<string, unknown> = {
  name: '每日晨报',
  prompt: '汇总昨天的进展。',
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

const parse = (fields: Record<string, unknown>): AutomationTask =>
  taskFrom('daily-report', fields, {
    fail: invalidTask('daily-report'),
    defaultTimeZone: FALLBACK_TZ,
  });

/** 抛出来的到底是哪一类错。**断码不断文案。** */
function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return isAutomationError(error) ? error.code : `不是定时任务的错：${String(error)}`;
  }
  return '没有抛错';
}

describe('缺省：一律 fail-closed，宽限窗是唯一的例外', () => {
  it('没写「已启用」= 未启用——一份没写完的文档不该自己在无人值守时跑起来', () => {
    expect(parse(MINIMAL).enabled).toBe(false);
  });

  it('没写「执行权限」= 最窄的那一档', () => {
    expect(parse(MINIMAL).approvedMode).toBe('read-only');
  });

  it('没写宽限窗 = 缺省值，而不是 0', () => {
    /*
     * 这一格**不取最窄**，因为最窄在这里等于"永远不跑"：`graceSeconds` 为 0 意味着
     * "到点"退化成「墙钟与窗口起点毫秒相等」，而调度是按 tick 醒的，那个相等永远
     * 不会发生。fail-closed 的本意是"没写完的东西不要自己跑起来"，不是"写完了也不跑"。
     */
    expect(parse(MINIMAL).graceSeconds).toBe(DEFAULT_AUTOMATION_GRACE_SECONDS);
    expect(DEFAULT_AUTOMATION_GRACE_SECONDS).toBeGreaterThan(0);
  });

  it('没写时区 = 补组合根注入的那一个，不是悄悄用本机的', () => {
    expect(parse(MINIMAL).timeZone).toBe(FALLBACK_TZ);
  });

  it('没写生效区间 = 两端都不设限，且那一格真的存在（不是缺席）', () => {
    expect(parse(MINIMAL).effectiveRange).toEqual({ fromDate: null, untilDate: null });
  });

  it('可选的三格没写就是没有，不补一个空串', () => {
    const task = parse(MINIMAL);

    expect([task.workspaceId, task.modelProfileId, task.summon]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('上下界与 schedule.ts 是同一组数——"存得进去的一定跑得起来"', () => {
  /** 调度层收不收这条任务。**走真判定**，不抄一份边界过来。 */
  const schedulable = (task: AutomationTask): boolean => {
    try {
      evaluateSchedule(task, { lastEvaluatedEpochMs: null }, { epochMs: T0, timeZone: TZ });
      return true;
    } catch {
      return false;
    }
  };

  /** 解析层收不收这份文档；收得下就把那条任务交出来。 */
  const parsed = (fields: Record<string, unknown>): AutomationTask | undefined => {
    try {
      return parse({ ...MINIMAL, ...fields });
    } catch {
      return undefined;
    }
  };

  /**
   * **双向对齐**：解析层收下的调度层必须跑得起来，解析层拒掉的调度层也必须拒。
   *
   * 只验前一半是不够的——那样一个把上界收到 1 秒的解析层照样全绿，而它会让用户在
   * 界面上存不进一条本来完全合法的任务。
   */
  const bothAgreeOn = (fields: Record<string, unknown>, hint: string): void => {
    const task = parsed(fields);
    if (task === undefined) {
      // 解析层拒了：拿一份**结构合法但取值相同**的任务问调度层，它必须也拒。
      expect([hint, schedulable({ ...parse(MINIMAL), ...(fields as object) })]).toEqual([
        hint,
        false,
      ]);
      return;
    }
    expect([hint, schedulable(task)]).toEqual([hint, true]);
  };

  it('宽限窗：0 与上界都收，上界加一秒两层一起拒', () => {
    bothAgreeOn({ graceSeconds: 0 }, '下界');
    bothAgreeOn({ graceSeconds: MAX_AUTOMATION_GRACE_SECONDS }, '上界');
    bothAgreeOn({ graceSeconds: MAX_AUTOMATION_GRACE_SECONDS + 1 }, '越界');
  });

  it('宽限窗上界就是调度层那个数，不是两个各自正确的数', () => {
    // 判据落在**数本身**：两处任何一处被改动，这一条当场红。
    expect(MAX_AUTOMATION_GRACE_SECONDS).toBe(24 * 60 * 60);
  });

  it('间隔：1 与 100000 都收，0 与 100001 两层一起拒', () => {
    const interval = (every: number) => ({
      trigger: { kind: 'interval', every, unit: 'minutes', anchorEpochMs: T0 },
    });

    bothAgreeOn(interval(1), '下界');
    bothAgreeOn(interval(100_000), '上界');
    bothAgreeOn(interval(0), '零');
    bothAgreeOn(interval(100_001), '越界');
  });

  it('周期触发的时分：23:59 收，24:00 与 -1 分拒', () => {
    const at = (hour: number, minute: number) => ({
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour, minute } },
    });

    bothAgreeOn(at(23, 59), '上界');
    bothAgreeOn(at(24, 0), '小时越界');
    bothAgreeOn(at(0, -1), '分钟越界');
  });

  it('每周的星期与每月的日期：闭集边界两层一致', () => {
    const weekly = (weekday: number) => ({
      trigger: {
        kind: 'calendar',
        cadence: { unit: 'weekly', weekday },
        at: { hour: 9, minute: 0 },
      },
    });
    const monthly = (dayOfMonth: number) => ({
      trigger: {
        kind: 'calendar',
        cadence: { unit: 'monthly', dayOfMonth },
        at: { hour: 9, minute: 0 },
      },
    });

    bothAgreeOn(weekly(6), '周六');
    bothAgreeOn(weekly(7), '没有第八天');
    bothAgreeOn(monthly(31), '31 号');
    bothAgreeOn(monthly(32), '32 号');
  });
});

/**
 * **校验报错要带参数名与合法取值。**
 *
 * 这些消息经 `node/tools/index.ts` 的 `failFor` 原样成为工具失败文本，读者是模型：
 * 它手里的是参数名（`approvedMode`、`trigger.cadence.weekday`），不是界面标签
 * （「执行权限」「星期」）。从前的消息用界面标签、称「您」，模型读到「「执行权限」不接受
 * 「完全访问」」时得自己猜那是哪一格、合法值长什么样。
 *
 * 判据落在**参数名与合法取值在不在**，不比整句措辞。
 */
describe('校验报错带参数名与合法取值', () => {
  function messageOf(run: () => unknown): string {
    try {
      run();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return '没有抛错';
  }

  const cases: readonly [string, Record<string, unknown>, readonly string[]][] = [
    [
      'approvedMode 未知值',
      { approvedMode: 'full' },
      ['approvedMode', 'read-only', 'workspace-write'],
    ],
    [
      'approvedMode 完全访问',
      { approvedMode: 'danger-full-access' },
      ['approvedMode', 'read-only', 'workspace-write'],
    ],
    ['timeZone 拼错', { timeZone: 'Asia/Shangahi' }, ['timeZone']],
    [
      'graceSeconds 越界',
      { graceSeconds: -1 },
      ['graceSeconds', '0', String(MAX_AUTOMATION_GRACE_SECONDS)],
    ],
    [
      'weekday 越界',
      {
        trigger: {
          kind: 'calendar',
          cadence: { unit: 'weekly', weekday: 7 },
          at: { hour: 9, minute: 0 },
        },
      },
      ['trigger.cadence.weekday', '0', '6'],
    ],
    [
      'trigger.kind 未知',
      { trigger: { kind: 'cron', expr: '0 9 * * *' } },
      ['trigger.kind', 'calendar', 'interval', 'once'],
    ],
    [
      'trigger.at.hour 越界',
      { trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 24, minute: 0 } } },
      ['trigger.at.hour', '0', '23'],
    ],
    [
      'effectiveRange 起点坏',
      { effectiveRange: { fromDate: '2026-02-30' } },
      ['effectiveRange.fromDate'],
    ],
  ];

  it.each(cases)('%s：消息里带着参数名与合法取值', (_hint, fields, expected) => {
    const said = messageOf(() => parse({ ...MINIMAL, ...fields }));

    expect(expected.filter((part) => !said.includes(part))).toEqual([]);
  });

  it('消息不称「您」，也不用界面标签代替参数名', () => {
    const said = cases.map(([, fields]) => messageOf(() => parse({ ...MINIMAL, ...fields })));

    expect(
      said.filter((one) => /您|「执行权限」|「宽限窗|「星期」|「触发方式」/.test(one)),
    ).toEqual([]);
  });
});

describe('闭集：不在其中的一律拒，不猜、不退回缺省', () => {
  it('「完全访问」这一档在解析层就被拒掉', () => {
    expect(codeOf(() => parse({ ...MINIMAL, approvedMode: 'danger-full-access' }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
  });

  it('cron 落在"未知触发形态"这一档，而不是被解析成什么', () => {
    expect(codeOf(() => parse({ ...MINIMAL, trigger: { kind: 'cron', expr: '0 9 * * *' } }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
  });

  it('时区名拼错当场拒——不拒的话它会安静退回本机时区，三处都看不出哪里不对', () => {
    expect(codeOf(() => parse({ ...MINIMAL, timeZone: 'Asia/Shangahi' }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
  });

  it('召唤：缺来源（含旧形状）拒，不悄悄退回"不召唤"', () => {
    expect(codeOf(() => parse({ ...MINIMAL, summon: { kind: 'expert', id: 'x' } }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
    expect(
      parse({ ...MINIMAL, summon: { provider: '@fixture/roster', id: 'core' } }).summon,
    ).toEqual({
      provider: '@fixture/roster',
      id: 'core',
    });
  });

  it('生效区间：起点晚于终点当场拒——那条任务永远不会触发', () => {
    expect(
      codeOf(() =>
        parse({ ...MINIMAL, effectiveRange: { fromDate: '2026-09-02', untilDate: '2026-09-01' } }),
      ),
    ).toBe('AUTOMATION_TASK_INVALID');
  });

  it('生效区间：那一天必须真实存在', () => {
    expect(codeOf(() => parse({ ...MINIMAL, effectiveRange: { fromDate: '2026-02-30' } }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
    expect(
      parse({ ...MINIMAL, effectiveRange: { fromDate: '2024-02-29' } }).effectiveRange,
    ).toEqual({ fromDate: '2024-02-29', untilDate: null });
  });

  /**
   * **绝对时刻不接受 ISO 字符串**——那是上一版的落盘形态。悄悄兼容它的代价是
   * `Date.parse` 认得半打互不等价的写法，而不带偏移的那种由运行环境决定含义。
   */
  it('单次触发的时刻只收 epoch 毫秒，不收 ISO 字符串', () => {
    expect(
      codeOf(() =>
        parse({ ...MINIMAL, trigger: { kind: 'once', atEpochMs: '2026-09-01T09:00:00Z' } }),
      ),
    ).toBe('AUTOMATION_TASK_INVALID');
  });

  it('必填的两格缺一个就拒', () => {
    expect(codeOf(() => parse({ ...MINIMAL, name: '   ' }))).toBe('AUTOMATION_TASK_INVALID');
    expect(codeOf(() => parse({ ...MINIMAL, prompt: undefined }))).toBe('AUTOMATION_TASK_INVALID');
  });
});

describe('落盘形态：标识不在正文里，且读写是同一套', () => {
  it('写下去的文档里没有 taskId——文件名就是标识', () => {
    const doc: unknown = JSON.parse(documentOf(parse(MINIMAL)));

    expect(Object.prototype.hasOwnProperty.call(doc, 'taskId')).toBe(false);
  });

  it('写出去再读回来是同一条任务，一格不差', () => {
    const task = parse({
      ...MINIMAL,
      enabled: true,
      workspaceId: 'ws-1',
      modelProfileId: 'default',
      summon: { provider: 'expert-package', id: 'analyst' },
      approvedMode: 'workspace-write',
      timeZone: TZ,
      graceSeconds: 60,
      effectiveRange: { fromDate: '2026-01-01', untilDate: '2026-12-31' },
    });

    expect(parseTask(KEY, 'daily-report', documentOf(task), FALLBACK_TZ)).toEqual(task);
  });

  it('缺省补齐之后再落盘：第二次读回来不再依赖注入的那个时区', () => {
    // "没写时区"这件含糊事只有一次机会存在——补上的那个值参与落盘。
    const first = parse(MINIMAL);

    expect(parseTask(KEY, 'daily-report', documentOf(first), 'Europe/Paris').timeZone).toBe(
      FALLBACK_TZ,
    );
  });

  it('文件里不是合法 JSON、或不是一个对象：报的是"读不回来"那一档', () => {
    expect(codeOf(() => parseTask(KEY, 'daily-report', '{ 这不是 JSON', FALLBACK_TZ))).toBe(
      'AUTOMATION_TASK_CORRUPT',
    );
    expect(codeOf(() => parseTask(KEY, 'daily-report', '[]', FALLBACK_TZ))).toBe(
      'AUTOMATION_TASK_CORRUPT',
    );
  });

  it('那条错说得出位置与下一步——用户唯一照得着修的东西', () => {
    try {
      parseTask(KEY, 'daily-report', '{ 这不是 JSON', FALLBACK_TZ);
      expect.unreachable('这一条本该抛错');
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      // 断的是信息量不是文案：位置（去哪儿改）与下一步（改完就好了）。
      expect(said).toContain(KEY);
      expect(said).toContain('请修正该文件后重试');
    }
  });

  it('标识从文档键上切下来，不认后缀之外的东西', () => {
    expect(taskIdOf(KEY)).toBe('daily-report');
    expect(taskIdOf('daily-report.json')).toBe('daily-report');
  });
});

describe('运行记录：审计流被外部改写过时说得出来', () => {
  const RUN = {
    taskId: 'daily-report',
    windowKey: 'sched.v1:daily-report:1',
    at: T0,
    status: 'succeeded',
    task: { ...MINIMAL, timeZone: TZ },
  };

  it('一条完整的记录读得回来，快照里那份任务同样过校验', () => {
    const record = parseRun('daily-report', 1, RUN, FALLBACK_TZ);

    expect([record.status, record.windowKey, record.task.timeZone]).toEqual([
      'succeeded',
      RUN.windowKey,
      TZ,
    ]);
  });

  it('少了当时那份快照 = 记录坏了，不是一条没有任务的记录', () => {
    const withoutTask = { ...RUN, task: undefined };

    expect(codeOf(() => parseRun('daily-report', 1, withoutTask, FALLBACK_TZ))).toBe(
      'AUTOMATION_RUN_CORRUPT',
    );
  });

  it('时刻缺了或不是数字：同一档', () => {
    expect(codeOf(() => parseRun('daily-report', 1, { ...RUN, at: '刚刚' }, FALLBACK_TZ))).toBe(
      'AUTOMATION_RUN_CORRUPT',
    );
  });

  it('结果不在闭集里：拒，不猜成失败也不猜成成功', () => {
    expect(
      codeOf(() => parseRun('daily-report', 1, { ...RUN, status: 'maybe' }, FALLBACK_TZ)),
    ).toBe('AUTOMATION_RUN_CORRUPT');
  });
});

/**
 * **相位锚点缺席**：`anchorEpochMs` 是一个人用编辑器写不出来的字段（它的语义是绝对
 * 时间线上的一个点，界面才有本事把它显示成人话）。此前缺这一格 = 整份文档坏掉，
 * 而那条错（「「起算时刻」必须是一个绝对时刻（epoch 毫秒），收到的是 undefined」）
 * 对一个正在手工编辑的人**没有任何可操作性**——他没有任何办法知道该填什么数。
 *
 * 补齐的值**必须与读取时刻无关**，这不是洁癖：调度循环**每一拍都重新 `scanTasks()`**
 * （`node/loop.ts` 的 `runRound`）。补一个跟着"此刻"走的锚点，等于每一拍都把起点推到
 * 下一格网格上，而 `rawWindowAfter` 在 `at < anchorEpochMs` 时返回的正是那个起点——
 * 于是这条任务的下一次触发**永远在未来**，一次都不会执行，且沿途没有任何一处报错。
 *
 * 取 0（epoch 原点）而不是别的常数：窗口集合是 `anchor + k × 周期`，`anchor` 取周期的
 * 任意整数倍给出的是**同一个集合**，而 0 是其中唯一一个不依赖任何外部事实的取值——
 * 它与工具那一侧算出来的锚点（`(⌊now / 周期⌋ + 1) × 周期`）落在同一张网格上。
 */
describe('间隔触发：手工写的文档没有相位锚点', () => {
  const noAnchor = { kind: 'interval', every: 5, unit: 'minutes' } as const;

  it('缺席即补在网格原点，整份文档照常读得回来', () => {
    expect(parse({ ...MINIMAL, trigger: { ...noAnchor } }).trigger).toEqual({
      kind: 'interval',
      every: 5,
      unit: 'minutes',
      anchorEpochMs: 0,
    });
  });

  it('补出来的锚点与读取时刻无关：同一份文档读两次是同一条时间线', () => {
    // 变异检验的落点：实现里但凡取了一次墙钟，这一条与上一条必有一条红。
    const first = parse({ ...MINIMAL, trigger: { ...noAnchor } });
    const second = parse({ ...MINIMAL, trigger: { ...noAnchor } });

    expect(first.trigger).toEqual(second.trigger);
  });

  it('补齐之后调度层照样算得出下一次触发，且它就是网格上紧邻的那一格', () => {
    const task = parse({ ...MINIMAL, trigger: { ...noAnchor }, timeZone: TZ });
    const period = 5 * 60_000;
    // `T0` 本身就落在这张网格上（它是 300000 的整数倍），因此下一格是 `T0 + 一个周期`。
    // 断言到具体的那一刻而不是"能被周期整除"：后者对任何锚点都成立，杀不死"锚点跟着
    // 墙钟走"这个变异。
    const decision = evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: T0 },
      { epochMs: T0, timeZone: TZ },
    );

    expect(decision.next?.startEpochMs).toBe(T0 + period);
  });

  it('补齐的代价是真的：从没跑过的那一拍，紧邻的那个窗口就算到点', () => {
    /*
     * 这一条守的是**被认下来的那个代价本身**，不是它的实现细节。
     *
     * 上面几条断的是 `anchorEpochMs === 0` 与"下一次是哪一刻"；把这个常数换成一个
     * 未来的时刻，那几条会红——但它们红的理由是"数不对"，说不出真正变了的是什么。
     * 真正变了的是：起点落在未来时，`rawWindowAfter` 返回的就是那个起点，于是这条
     * 任务的第一拍**永远没有到点的窗口**，一次都不会执行且沿途不报错。
     *
     * 判据因此落在 `due` 上：从没跑过（游标为空 → 下界是 `now - 宽限窗`）、此刻刚过
     * 一个网格点，这一拍必须真的判为到点。
     */
    const task = parse({ ...MINIMAL, trigger: { ...noAnchor }, timeZone: TZ });
    const justAfterGrid = T0 + 30_000;

    const decision = evaluateSchedule(
      task,
      { lastEvaluatedEpochMs: null },
      { epochMs: justAfterGrid, timeZone: TZ },
    );

    // 只留这一句：第二句「间隔小于一个周期」在上一句成立时恒真（30 秒 < 5 分钟），
    // 那是装饰不是判据，而恒真的断言只会让人以为这里守了两道。
    expect(decision.due?.startEpochMs).toBe(T0);
  });

  it('写了但写坏了仍然拒——补齐只对"没写"生效，不对"写错了"生效', () => {
    expect(
      codeOf(() => parse({ ...MINIMAL, trigger: { ...noAnchor, anchorEpochMs: '刚刚' } })),
    ).toBe('AUTOMATION_TASK_INVALID');
    expect(
      codeOf(() => parse({ ...MINIMAL, trigger: { ...noAnchor, anchorEpochMs: Number.NaN } })),
    ).toBe('AUTOMATION_TASK_INVALID');
  });

  it('单次触发的执行时刻**不**补：那一格缺席时没有任何值能代表用户的意思', () => {
    // 与上面那一档刻意不同：`atEpochMs` 说的是"哪一刻跑这一次"，补一个默认值等于
    // 替用户挑了一个他从没说过的时刻，而 `anchorEpochMs` 补的只是相位，跑的时刻不变。
    expect(codeOf(() => parse({ ...MINIMAL, trigger: { kind: 'once' } }))).toBe(
      'AUTOMATION_TASK_INVALID',
    );
  });
});

describe('「允许读取网页」（networkRead）', () => {
  it('旧文档缺这一格：视为关', () => {
    expect(parse(MINIMAL).networkRead).toBe(false);
  });

  it.each(['true', 1, null, 'yes'])('不是布尔值（%j）：判为坏文档', (value) => {
    expect(codeOf(() => parse({ ...MINIMAL, networkRead: value }))).toBe('AUTOMATION_TASK_INVALID');
  });

  it('开启时写出并读得回来；关闭时不写这一格（旧文件重新保存不多出一行）', () => {
    const on = parse({ ...MINIMAL, networkRead: true });
    const off = parse({ ...MINIMAL, networkRead: false });
    const onDoc = JSON.parse(documentOf(on)) as Record<string, unknown>;
    const offDoc = JSON.parse(documentOf(off)) as Record<string, unknown>;

    expect(parseTask(KEY, 'daily-report', documentOf(on), FALLBACK_TZ).networkRead).toBe(true);
    expect([onDoc.networkRead, 'networkRead' in offDoc]).toEqual([true, false]);
  });
});
