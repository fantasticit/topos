import { describe, expect, it } from 'vitest';

import {
  MAX_MISSED_WINDOWS,
  evaluateSchedule,
  idempotencyKeyOf,
  resolveLocalDateTime,
  windowStartOfKey,
  type ScheduleCursor,
  type ScheduleTrigger,
  type ScheduledTask,
  type WallClockReading,
} from '@/schedule';

/**
 * 一个**真实**的、每年切两次的时区。夏令时那两条用例必须用真时区 + 真切换日，
 * 不能用固定偏移伪造——伪造的那份不会因为 `Intl` 或 tzdata 变化而说话。
 *
 * 2026 年的两个切换点（已由 `Intl` 核对）：
 *  - 前拨：2026-03-08T10:00:00Z，本地 01:59:59 PST 之后直接跳到 03:00 PDT（02:00~02:59 不存在）
 *  - 回拨：2026-11-01T09:00:00Z，本地 01:59:59 PDT 之后回到 01:00 PST（01:00~01:59 出现两次）
 */
const LA = 'America/Los_Angeles';

const at = (iso: string): number => Date.parse(iso);

/** 墙钟是**注入的参数**，不是 `new Date()`——本模块一个字节的当前时间都不自己取。 */
const clock = (iso: string, timeZone = LA): WallClockReading => ({
  epochMs: at(iso),
  timeZone,
});

const cursorAt = (iso: string | null): ScheduleCursor => ({
  lastEvaluatedEpochMs: iso === null ? null : at(iso),
});

const task = (trigger: ScheduleTrigger, overrides: Partial<ScheduledTask> = {}): ScheduledTask => ({
  taskId: 'task-1',
  trigger,
  effectiveRange: { fromDate: null, untilDate: null },
  graceSeconds: 60,
  ...overrides,
});

const dailyAt = (hour: number, minute = 0): ScheduleTrigger => ({
  kind: 'calendar',
  cadence: { unit: 'daily' },
  at: { hour, minute },
});

const startsOf = (windows: readonly { readonly startEpochMs: number }[]): number[] =>
  windows.map((w) => w.startEpochMs);

describe('三种触发形态', () => {
  it('每天：下一个窗口是本地时刻，不是固定 UTC 偏移', () => {
    // 6 月的洛杉矶是 PDT（UTC-7），本地 09:00 = 16:00Z。
    const decision = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T15:30:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(decision.next?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
  });

  it('每周某日：只在该本地星期几触发', () => {
    // 2026-03-04 是周三；下一个周一是 2026-03-09（已是 PDT，09:00 本地 = 16:00Z）。
    const weekly: ScheduleTrigger = {
      kind: 'calendar',
      cadence: { unit: 'weekly', weekday: 1 },
      at: { hour: 9, minute: 0 },
    };
    const decision = evaluateSchedule(
      task(weekly),
      cursorAt('2026-03-04T19:00:00Z'),
      clock('2026-03-04T20:00:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(decision.missed).toHaveLength(0);
    expect(decision.next?.startEpochMs).toBe(at('2026-03-09T16:00:00Z'));
  });

  it('每月某日：没有这一天的月份整月不触发，不落到月末', () => {
    // 每月 31 日 09:00：1/31 之后的下一个是 3/31，**二月整月跳过**。
    const monthly: ScheduleTrigger = {
      kind: 'calendar',
      cadence: { unit: 'monthly', dayOfMonth: 31 },
      at: { hour: 9, minute: 0 },
    };
    const decision = evaluateSchedule(
      task(monthly),
      cursorAt('2026-01-31T19:00:00Z'),
      clock('2026-01-31T20:00:00Z'),
    );
    // 2026-03-31 已是 PDT：09:00 本地 = 16:00Z。若实现"落到 2 月最后一天"，这里会是 2 月。
    expect(decision.next?.startEpochMs).toBe(at('2026-03-31T16:00:00Z'));
  });

  it('按间隔：相位由锚点决定，与本地时刻无关', () => {
    const interval: ScheduleTrigger = {
      kind: 'interval',
      every: 30,
      unit: 'minutes',
      anchorEpochMs: at('2026-06-01T00:07:00Z'),
    };
    const decision = evaluateSchedule(
      task(interval),
      cursorAt('2026-06-01T09:00:00Z'),
      clock('2026-06-01T09:20:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(decision.next?.startEpochMs).toBe(at('2026-06-01T09:37:00Z'));
  });

  it('按间隔：小时单位换算成同一条时间线', () => {
    const interval: ScheduleTrigger = {
      kind: 'interval',
      every: 6,
      unit: 'hours',
      anchorEpochMs: at('2026-06-01T00:00:00Z'),
    };
    const decision = evaluateSchedule(
      task(interval),
      cursorAt('2026-06-01T13:00:00Z'),
      clock('2026-06-01T13:00:00Z'),
    );
    expect(decision.next?.startEpochMs).toBe(at('2026-06-01T18:00:00Z'));
  });

  it('单次：到点即触发，触发之后不再有窗口', () => {
    const once: ScheduleTrigger = { kind: 'once', atEpochMs: at('2026-06-01T16:00:00Z') };
    const fired = evaluateSchedule(
      task(once),
      cursorAt('2026-06-01T15:59:00Z'),
      clock('2026-06-01T16:00:10Z'),
    );
    expect(fired.due?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
    // 还没跑完，这一拍不许判"耗尽"——否则调用方会在运行前就把任务停用。
    expect(fired.exhausted).toBe(false);

    const afterwards = evaluateSchedule(task(once), fired.cursor, clock('2026-06-01T16:05:00Z'));
    expect(afterwards.due).toBeNull();
    expect(afterwards.next).toBeNull();
    expect(afterwards.exhausted).toBe(true);
  });

  it('生效区间：区间开始之前不触发，但下一个窗口指向区间之内', () => {
    const scoped = task(dailyAt(9), {
      effectiveRange: { fromDate: '2026-06-10', untilDate: null },
    });
    const decision = evaluateSchedule(
      scoped,
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(decision.missed).toHaveLength(0);
    expect(decision.next?.startEpochMs).toBe(at('2026-06-10T16:00:00Z'));
  });

  it('生效区间：末端那一整个本地日仍在区间内，再往后就耗尽', () => {
    const scoped = task(dailyAt(9), {
      effectiveRange: { fromDate: null, untilDate: '2026-06-10' },
    });
    const inside = evaluateSchedule(
      scoped,
      cursorAt('2026-06-09T20:00:00Z'),
      clock('2026-06-09T21:00:00Z'),
    );
    expect(inside.next?.startEpochMs).toBe(at('2026-06-10T16:00:00Z'));

    const after = evaluateSchedule(
      scoped,
      cursorAt('2026-06-11T00:00:00Z'),
      clock('2026-06-11T16:00:00Z'),
    );
    expect(after.due).toBeNull();
    expect(after.next).toBeNull();
    expect(after.exhausted).toBe(true);
  });

  it('Webhook：永不到点、不留错过、也不耗尽（否则调用方会把等调用的任务停用）', () => {
    const decision = evaluateSchedule(
      task({ kind: 'webhook' }),
      cursorAt('2026-06-01T00:00:00Z'),
      clock('2026-06-11T16:00:00Z'),
    );
    expect({
      due: decision.due,
      missed: decision.missed,
      next: decision.next,
      exhausted: decision.exhausted,
    }).toEqual({ due: null, missed: [], next: null, exhausted: false });
  });
});

describe('语义一：每个 tick 按墙钟重新判', () => {
  it('合盖八小时后醒来：错过的那个窗口不当场补跑', () => {
    // "算一次 delta 然后 setTimeout" 的实现在这里会立刻跑一次（定时器不计休眠，
    // 醒来时 delta 早已到期）。按墙钟重判的结论必须是"错过了，不跑"。
    const decision = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T23:00:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(startsOf(decision.missed)).toEqual([at('2026-06-01T16:00:00Z')]);
    expect(decision.next?.startEpochMs).toBe(at('2026-06-02T16:00:00Z'));
  });

  it('跨春令时：下一个窗口离上一个是 23 小时，不是 24', () => {
    // 这条专杀"上次时刻 + 固定周期"的算法：本地 09:00 在切换日只隔 23 小时。
    const previousWindow = at('2026-03-07T17:00:00Z'); // 09:00 PST
    const decision = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-03-07T17:30:00Z'),
      clock('2026-03-07T18:00:00Z'),
    );
    expect(decision.next?.startEpochMs).toBe(at('2026-03-08T16:00:00Z'));
    expect((decision.next?.startEpochMs ?? 0) - previousWindow).toBe(23 * 3_600_000);
  });

  it('跨秋令时：下一个窗口离上一个是 25 小时', () => {
    const previousWindow = at('2026-10-31T16:00:00Z'); // 09:00 PDT
    const decision = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-10-31T16:30:00Z'),
      clock('2026-10-31T17:00:00Z'),
    );
    expect(decision.next?.startEpochMs).toBe(at('2026-11-01T17:00:00Z'));
    expect((decision.next?.startEpochMs ?? 0) - previousWindow).toBe(25 * 3_600_000);
  });

  it('同一个 (任务, 游标)，墙钟不同则结论不同', () => {
    const definition = task(dailyAt(9));
    const beforeWindow = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T15:59:00Z'),
    );
    const insideGrace = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:30Z'),
    );
    expect(beforeWindow.due).toBeNull();
    expect(insideGrace.due?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
  });
});

describe('语义二：宽限窗', () => {
  it('正点即到点（宽限为零时也成立）', () => {
    const decision = evaluateSchedule(
      task(dailyAt(9), { graceSeconds: 0 }),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:00Z'),
    );
    expect(decision.due?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
  });

  it('窗口后 30 秒、宽限 60 秒：仍算到点', () => {
    // 没有宽限窗的实现要求 now 与窗口逐毫秒相等，这条会红——那正是"永远不跑"。
    const decision = evaluateSchedule(
      task(dailyAt(9), { graceSeconds: 60 }),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:30Z'),
    );
    expect(decision.due?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
    expect(decision.missed).toHaveLength(0);
  });

  it('窗口后 10 分钟、宽限 60 秒：算错过而不是到点', () => {
    // 不设上界的实现"醒一次跑一次"，这条会红。
    const decision = evaluateSchedule(
      task(dailyAt(9), { graceSeconds: 60 }),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:10:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(startsOf(decision.missed)).toEqual([at('2026-06-01T16:00:00Z')]);
  });

  it('宽限窗的边界是闭区间，越过一毫秒即错过', () => {
    const definition = task(dailyAt(9), { graceSeconds: 60 });
    const onEdge = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:01:00.000Z'),
    );
    const pastEdge = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:01:00.001Z'),
    );
    expect(onEdge.due?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
    expect(pastEdge.due).toBeNull();
    expect(startsOf(pastEdge.missed)).toEqual([at('2026-06-01T16:00:00Z')]);
  });
});

describe('语义三：错过的窗口跳过、不补跑、留痕', () => {
  const everyHalfHour: ScheduleTrigger = {
    kind: 'interval',
    every: 30,
    unit: 'minutes',
    anchorEpochMs: at('2026-06-01T00:00:00Z'),
  };

  it('停了三小时：只跑最新那一个，其余五个只留痕', () => {
    const decision = evaluateSchedule(
      task(everyHalfHour),
      cursorAt('2026-06-01T09:00:00Z'),
      clock('2026-06-01T12:00:30Z'),
    );
    expect(decision.due?.startEpochMs).toBe(at('2026-06-01T12:00:00Z'));
    // "补跑"的实现会把这五个也交出去执行 —— 这里断言它们只出现在 missed 里。
    expect(startsOf(decision.missed)).toEqual([
      at('2026-06-01T09:30:00Z'),
      at('2026-06-01T10:00:00Z'),
      at('2026-06-01T10:30:00Z'),
      at('2026-06-01T11:00:00Z'),
      at('2026-06-01T11:30:00Z'),
    ]);
    expect(decision.missedTruncated).toBe(false);
  });

  it('最新那个也超了宽限：一个都不跑，六个全部留痕', () => {
    const decision = evaluateSchedule(
      task(everyHalfHour),
      cursorAt('2026-06-01T09:00:00Z'),
      clock('2026-06-01T12:20:00Z'),
    );
    expect(decision.due).toBeNull();
    expect(decision.missed).toHaveLength(6);
    expect(startsOf(decision.missed)[0]).toBe(at('2026-06-01T09:30:00Z'));
    expect(startsOf(decision.missed)[5]).toBe(at('2026-06-01T12:00:00Z'));
  });

  it('停机太久：留痕有上限，且明说被截断', () => {
    const decision = evaluateSchedule(
      task(everyHalfHour),
      cursorAt('2026-06-01T09:00:00Z'),
      clock('2026-06-02T09:00:30Z'),
    );
    expect(decision.due?.startEpochMs).toBe(at('2026-06-02T09:00:00Z'));
    expect(decision.missed).toHaveLength(MAX_MISSED_WINDOWS);
    expect(decision.missedTruncated).toBe(true);
  });

  it('从未判过（游标为空）：不报告任何错过', () => {
    const decision = evaluateSchedule(
      task(everyHalfHour),
      cursorAt(null),
      clock('2026-06-01T12:00:30Z'),
    );
    expect(decision.due?.startEpochMs).toBe(at('2026-06-01T12:00:00Z'));
    expect(decision.missed).toHaveLength(0);
  });

  it('游标向前推进到本次墙钟，下一拍不会重判同一批窗口', () => {
    const definition = task(everyHalfHour);
    const first = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T09:00:00Z'),
      clock('2026-06-01T12:00:30Z'),
    );
    expect(first.cursor.lastEvaluatedEpochMs).toBe(at('2026-06-01T12:00:30Z'));

    const second = evaluateSchedule(definition, first.cursor, clock('2026-06-01T12:00:45Z'));
    expect(second.due).toBeNull();
    expect(second.missed).toHaveLength(0);
  });
});

describe('语义四：幂等键', () => {
  it('同一个任务、同一个窗口、不同墙钟：键完全相同', () => {
    const definition = task(dailyAt(9));
    const early = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:00Z'),
    );
    const late = evaluateSchedule(
      definition,
      cursorAt('2026-06-01T15:30:00Z'),
      clock('2026-06-01T16:00:59Z'),
    );
    expect(early.due?.idempotencyKey).toBe(late.due?.idempotencyKey);
    expect(early.due?.idempotencyKey).toBe(idempotencyKeyOf('task-1', at('2026-06-01T16:00:00Z')));
  });

  it('改了宽限窗与生效区间：只要窗口没变，键就不变', () => {
    // 键只能是 (任务, 窗口) 的函数。掺进任务定义的话，用户在「定时任务」页改一个字段
    // 就会让已经跑过的那个窗口重新变成"没跑过"。
    const loose = evaluateSchedule(
      task(dailyAt(9), { graceSeconds: 600 }),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:30Z'),
    );
    const scoped = evaluateSchedule(
      task(dailyAt(9), {
        graceSeconds: 60,
        effectiveRange: { fromDate: '2026-05-01', untilDate: '2026-12-31' },
      }),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T16:00:30Z'),
    );
    expect(loose.due?.idempotencyKey).toBe(scoped.due?.idempotencyKey);
  });

  it('不同窗口、不同任务：键互不相同', () => {
    const window = at('2026-06-01T16:00:00Z');
    expect(idempotencyKeyOf('task-1', window)).not.toBe(idempotencyKeyOf('task-1', window + 1));
    expect(idempotencyKeyOf('task-1', window)).not.toBe(idempotencyKeyOf('task-2', window));
  });

  it('任务标识里的分隔符与空白被转义：键恒为三段、单行的 token', () => {
    /*
     * 这条守的是**转义**本身，不是"两个键不相等"——后者在这个形状下无论转不转义都成立
     * （末段是纯数字，从右边切一刀就能分开），断言不相等等于没断言。
     * 有区分力的性质是：键要进只追加的运行记录，里面混进换行就把那一行劈成两行。
     */
    const key = idempotencyKeyOf('a:b\n c', 7);
    expect(key.split(':')).toHaveLength(3);
    expect(/\s/.test(key)).toBe(false);
    expect(idempotencyKeyOf('a:b', 7)).not.toBe(idempotencyKeyOf('a', 7));
  });

  /**
   * **反解**：从一条运行记录的 `windowKey` 认回它是哪个窗口。
   *
   * 导出诊断信息要靠它把一条运行记录接回那次触发开出来的会话——会话标识是
   * `auto-<taskId>-<窗口起点>`，而运行记录里存的只有键。
   *
   * 判据是与 `idempotencyKeyOf` 的**往返**：两个函数在同一个文件里，格式一改必须
   * 两侧同时断，而只钉死几个字面量的用例在那时照样绿。
   */
  it('从键反解得回窗口起点，任务标识里带分隔符也不例外', () => {
    for (const taskId of ['task-1', 'a:b\n c', 'a', '中文']) {
      const start = at('2026-06-01T16:00:00Z');
      expect(windowStartOfKey(idempotencyKeyOf(taskId, start))).toBe(start);
    }
  });

  it('认不出来的键返回 undefined，不拿 0 顶上', () => {
    // 0 会被下游当成一个真的窗口起点，拼出一条根本不存在的会话标识去读盘。
    for (const bad of ['', 'sched.v1:a', 'sched.v2:a:1', 'sched.v1:a:not-a-number', 'a:b:1']) {
      expect(windowStartOfKey(bad)).toBeUndefined();
    }
  });

  it('错过的窗口也带键：留痕与"跑过没有"问的是同一个键空间', () => {
    const decision = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-06-01T15:00:00Z'),
      clock('2026-06-01T23:00:00Z'),
    );
    expect(decision.missed[0]?.idempotencyKey).toBe(
      idempotencyKeyOf('task-1', at('2026-06-01T16:00:00Z')),
    );
  });
});

describe('夏令时：缺失的那一小时（前拨）', () => {
  it('落在空洞里的本地时刻顺移到跳变后的第一瞬，而不是静默消失', () => {
    const resolved = resolveLocalDateTime('2026-03-08', { hour: 2, minute: 30 }, LA);
    expect(resolved.kind).toBe('skipped');
    expect(resolved.epochMs).toBe(at('2026-03-08T10:00:00Z'));
    expect(resolved.discardedEpochMs).toBeNull();
  });

  it('调度器在切换日仍然给出一个窗口，位置就是跳变点', () => {
    const decision = evaluateSchedule(
      task(dailyAt(2, 30)),
      cursorAt('2026-03-08T00:00:00Z'),
      clock('2026-03-08T09:00:00Z'),
    );
    expect(decision.next?.startEpochMs).toBe(at('2026-03-08T10:00:00Z'));
  });

  it('切换日只产出一个窗口，不是零个也不是两个', () => {
    const decision = evaluateSchedule(
      task(dailyAt(2, 30)),
      cursorAt('2026-03-08T00:00:00Z'),
      clock('2026-03-09T00:00:00Z'),
    );
    expect(startsOf(decision.missed)).toEqual([at('2026-03-08T10:00:00Z')]);
  });

  it('切换日之外的同一个任务照常在本地 02:30', () => {
    const resolved = resolveLocalDateTime('2026-03-07', { hour: 2, minute: 30 }, LA);
    expect(resolved.kind).toBe('exact');
    expect(resolved.epochMs).toBe(at('2026-03-07T10:30:00Z'));
  });
});

describe('夏令时：重复的那一小时（回拨）', () => {
  it('本地时刻出现两次时取第一次，第二次明确记为被舍弃', () => {
    const resolved = resolveLocalDateTime('2026-11-01', { hour: 1, minute: 30 }, LA);
    expect(resolved.kind).toBe('ambiguous');
    expect(resolved.epochMs).toBe(at('2026-11-01T08:30:00Z'));
    expect(resolved.discardedEpochMs).toBe(at('2026-11-01T09:30:00Z'));
  });

  it('每天一次的任务在回拨日只跑一次，不是两次', () => {
    const decision = evaluateSchedule(
      task(dailyAt(1, 30)),
      cursorAt('2026-11-01T00:00:00Z'),
      clock('2026-11-01T12:00:00Z'),
    );
    expect(startsOf(decision.missed)).toEqual([at('2026-11-01T08:30:00Z')]);
    expect(startsOf(decision.missed)).not.toContain(at('2026-11-01T09:30:00Z'));
  });

  it('按间隔的任务按绝对时间走，回拨既不多产也不少产窗口', () => {
    // 间隔说的是"每 N 分钟真实时间"，本地时钟重复一小时不该凭空多出一批窗口。
    const hourly: ScheduleTrigger = {
      kind: 'interval',
      every: 1,
      unit: 'hours',
      anchorEpochMs: at('2026-11-01T00:00:00Z'),
    };
    const decision = evaluateSchedule(
      task(hourly),
      cursorAt('2026-11-01T07:00:00Z'),
      clock('2026-11-01T10:00:00Z'),
    );
    expect(decision.due?.startEpochMs).toBe(at('2026-11-01T10:00:00Z'));
    expect(startsOf(decision.missed)).toEqual([
      at('2026-11-01T08:00:00Z'),
      at('2026-11-01T09:00:00Z'),
    ]);
  });
});

describe('时区由读数带入，不由进程环境决定', () => {
  it('同一个绝对时刻、不同时区，本地 09:00 的窗口落在不同的绝对时刻', () => {
    const shanghai = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-06-01T00:00:00Z'),
      clock('2026-06-01T00:30:00Z', 'Asia/Shanghai'),
    );
    const losAngeles = evaluateSchedule(
      task(dailyAt(9)),
      cursorAt('2026-06-01T00:00:00Z'),
      clock('2026-06-01T00:30:00Z', LA),
    );
    expect(shanghai.next?.startEpochMs).toBe(at('2026-06-01T01:00:00Z'));
    expect(losAngeles.next?.startEpochMs).toBe(at('2026-06-01T16:00:00Z'));
  });
});

describe('非法定义 fail-closed：抛错，而不是安静地不跑', () => {
  it.each([
    ['间隔为零', { kind: 'interval', every: 0, unit: 'minutes', anchorEpochMs: 0 }],
    [
      '月份日期越界',
      {
        kind: 'calendar',
        cadence: { unit: 'monthly', dayOfMonth: 32 },
        at: { hour: 9, minute: 0 },
      },
    ],
    [
      '星期越界',
      { kind: 'calendar', cadence: { unit: 'weekly', weekday: 7 }, at: { hour: 9, minute: 0 } },
    ],
    ['时刻越界', { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 24, minute: 0 } }],
  ] as const)('%s', (_name, trigger) => {
    expect(() =>
      evaluateSchedule(
        task(trigger as unknown as ScheduleTrigger),
        cursorAt(null),
        clock('2026-06-01T00:00:00Z'),
      ),
    ).toThrow();
  });

  it('负的宽限窗被拒绝', () => {
    expect(() =>
      evaluateSchedule(
        task(dailyAt(9), { graceSeconds: -1 }),
        cursorAt(null),
        clock('2026-06-01T00:00:00Z'),
      ),
    ).toThrow();
  });

  it('生效区间的日期格式不合法时被拒绝', () => {
    expect(() =>
      evaluateSchedule(
        task(dailyAt(9), { effectiveRange: { fromDate: '2026/06/10', untilDate: null } }),
        cursorAt(null),
        clock('2026-06-01T00:00:00Z'),
      ),
    ).toThrow();
  });
});
