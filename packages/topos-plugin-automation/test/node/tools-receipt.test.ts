/**
 * 回执**每一行的措辞由谁决定**（`node/tools/receipt.ts`）。
 *
 * ## 这一层此前只有 `includes` 级覆盖
 *
 * 别处的用例只问过"回执里出现过某个标识吗"，于是这个文件里的每一处分岔都杀不死：
 * `schedulerLinesOf` 的两支改成恒返回一行全绿；`taskLinesOf` 的"此后不会再有触发"、
 * 生效区间那一行的缺席、`describeTrigger` 的三支与星期表的下标、时刻格式化那一套，
 * **一条都没有覆盖**。而这些恰好全是"屏幕上写着一个时刻、任务在另一个时刻跑"这类
 * 错误唯一的出口。
 *
 * ## 断言落在哪一层
 *
 * 这一份**必须断到字面**，与仓里"测行为不测表现层"那条不冲突：本文件的产物就是一段
 * 交给模型逐字读的文本，它的行为**就是**那些字。但断的是**事实那一半**——时刻、星期、
 * 日子、条件行在不在——不是句子的语气。
 *
 * 任务对象一律经 `taskFrom` 造，不手搓：手搓得出一个解析层根本产不出的形状，那样这份
 * 用例守的就是一个不存在的现场。
 */
import { describe, expect, it } from 'vitest';

import { AUTOMATION_LIFECYCLE_SCOPE, type AutomationTask } from '@/index.js';
import { invalidTask, taskFrom } from '@/task-doc.js';
import {
  describeTrigger,
  localStampOf,
  schedulerLinesOf,
  taskLinesOf,
  taskReceiptOf,
} from '@/node/tools/receipt.js';
import type { AutomationSchedulerStatus } from '@/node/wiring.js';

const HOST_TZ = 'UTC';

/** 一条真的解析得出来的任务。**默认那一格全部由解析层补**。 */
function taskOf(fields: Readonly<Record<string, unknown>> = {}): AutomationTask {
  return taskFrom(
    'daily-digest',
    {
      name: '每日晨报',
      prompt: '读一遍昨天的提交。',
      workspaceId: 'ws-1',
      trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 5 } },
      ...fields,
    },
    { fail: invalidTask('daily-digest'), defaultTimeZone: HOST_TZ },
  );
}

const RUNNING: AutomationSchedulerStatus = {
  state: 'running',
  detail: '后台服务运行正常，定时任务将按计划执行。',
};

describe('localStampOf：绝对时刻 → 那个时区里的墙钟', () => {
  /*
   * **午夜那一格是一条明写下来的裁决**（`hourCycle: 'h23'`）：`hour12: false` 在部分
   * ICU 上把本地 00:00 格式化成 `24`，于是那个时刻会被读成第二天——一个只在午夜任务上
   * 现形、且只错一天的错。这条钉的是"零点显示成 0 时"。
   */
  it('本地午夜是 00:00，不是 12:00 也不是 24:00', () => {
    const midnight = Date.UTC(2026, 8, 1, 16, 0, 0);

    expect(localStampOf(midnight, 'Asia/Shanghai')).toBe('2026-09-02 00:00');
  });

  /*
   * **时区真的被用上了。** 缓存那张表若键错（例如只缓存第一份、或按别的东西键），
   * 同一个时刻在两个时区里会给出同一串字——而那正是"回执写着一个时刻、任务在另一个
   * 时刻跑"的成因。同一个时区连问两次也必须稳定（缓存不许改变答案）。
   */
  it('同一时刻在两个时区里是两个墙钟，且同一时区连问两次不变', () => {
    const at = Date.UTC(2026, 8, 1, 1, 30, 0);

    expect({
      utc: localStampOf(at, 'UTC'),
      shanghai: localStampOf(at, 'Asia/Shanghai'),
      again: localStampOf(at, 'UTC'),
    }).toEqual({
      utc: '2026-09-01 01:30',
      shanghai: '2026-09-01 09:30',
      again: '2026-09-01 01:30',
    });
  });
});

describe('describeTrigger：三种形态各一句话', () => {
  it('只运行一次那一档：报的是任务时区里的墙钟', () => {
    const trigger = { kind: 'once', atEpochMs: Date.UTC(2026, 8, 2, 1, 30) } as const;

    expect(describeTrigger(trigger, 'Asia/Shanghai')).toBe('2026-09-02 09:30 只运行一次');
  });

  it.each([
    [{ kind: 'interval', every: 30, unit: 'minutes', anchorEpochMs: 0 } as const, '每 30 分钟'],
    [{ kind: 'interval', every: 2, unit: 'hours', anchorEpochMs: 0 } as const, '每 2 小时'],
  ])('按间隔那一档：%o → %s', (trigger, text) => {
    expect(describeTrigger(trigger, HOST_TZ)).toBe(text);
  });

  it('按日历、每天那一档', () => {
    const trigger = {
      kind: 'calendar',
      cadence: { unit: 'daily' },
      at: { hour: 9, minute: 5 },
    } as const;

    expect(describeTrigger(trigger, HOST_TZ)).toBe('每天 09:05');
  });

  it('按日历、每月那一档', () => {
    const trigger = {
      kind: 'calendar',
      cadence: { unit: 'monthly', dayOfMonth: 15 },
      at: { hour: 0, minute: 0 },
    } as const;

    expect(describeTrigger(trigger, HOST_TZ)).toBe('每月 15 日 00:00');
  });

  /*
   * **整张星期表一次钉死，不只钉一天。**
   *
   * `weekday` 是 0（周日）到 6（周六），下标就是它自己——只验一天的话，把整张表转一位
   * （周一开头）能让六天里的五天错、而那一条用例照样绿。这七个数与 schema 里
   * 「0 是周日，6 是周六」那句说明是同一件事的两半：漂开的现象是用户说"每周一"，
   * 任务在周日跑，而回执上写的是"每周一"。
   */
  it('按日历、每周那一档：七个下标逐个对上', () => {
    const named = [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
      describeTrigger(
        {
          kind: 'calendar',
          cadence: { unit: 'weekly', weekday: weekday as 0 | 1 | 2 | 3 | 4 | 5 | 6 },
          at: { hour: 7, minute: 0 },
        },
        HOST_TZ,
      ),
    );

    expect(named).toEqual([
      '每周周日 07:00',
      '每周周一 07:00',
      '每周周二 07:00',
      '每周周三 07:00',
      '每周周四 07:00',
      '每周周五 07:00',
      '每周周六 07:00',
    ]);
  });
});

describe('taskLinesOf：一条任务摘出来的四行', () => {
  it('下一次触发算得出来时，报的是任务自己时区里的那个墙钟', () => {
    const task = taskOf({ timeZone: 'Asia/Shanghai' });

    const lines = taskLinesOf(task, Date.UTC(2026, 8, 2, 1, 5));

    expect(lines[2]).toBe('  下一次：2026-09-02 09:05');
  });

  /*
   * **"此后不会再有触发"必须说出口。** 这一档不说的话，用户看到的是一条"建好了"的
   * 任务——它与一条明天就会跑的任务在屏幕上长得一模一样，而它一次都不会再跑了。
   */
  it('此后不会再有触发时，那一行明说不会再有，而不是留空', () => {
    const lines = taskLinesOf(taskOf(), null);

    expect(lines[2]?.includes('不会再有')).toBe(true);
  });

  /**
   * **"不会再有"要按触发形态分两句**：单次任务是"那个时刻已过"，重复任务是"生效区间
   * 已过完"。合成一句"或"让模型把两种原因一起转告，用户得自己猜是哪一种。
   */
  it('单次任务与重复任务的"不会再有"是两句不同的话', () => {
    const once = taskLinesOf(
      taskOf({ trigger: { kind: 'once', atEpochMs: Date.UTC(2026, 0, 1) } }),
      null,
    )[2];
    const repeating = taskLinesOf(taskOf(), null)[2];

    expect({
      differ: once !== repeating,
      both: [once, repeating].every((l) => l?.includes('不会再有')),
    }).toEqual({ differ: true, both: true });
  });

  /** 启用与否只有一对词：「已启用」/「已停用」。「未启用」是从前的第三个说法。 */
  it('停用的那一条写「停用」，不写「未启用」', () => {
    const lines = taskLinesOf(taskOf({ enabled: false }), null);

    expect({
      disabled: lines[0]?.includes('停用'),
      legacy: lines.join('\n').includes('未启用'),
    }).toEqual({
      disabled: true,
      legacy: false,
    });
  });

  it('四行，且启用与否、工作区、执行权限各占一格', () => {
    const task = taskOf({ enabled: true, approvedMode: 'workspace-write' });

    const lines = taskLinesOf(task, null);

    expect({
      count: lines.length,
      head: lines[0],
      tail: lines[3],
    }).toEqual({
      count: 4,
      head: '- daily-digest｜每日晨报｜已启用',
      tail: '  工作区：ws-1｜执行权限：可写入工作区',
    });
  });

  it('开启「允许读取网页」时在执行权限后注明；关闭时与从前逐字节相同（上一条）', () => {
    const lines = taskLinesOf(taskOf({ networkRead: true }), null);

    expect(lines[3]).toBe('  工作区：ws-1｜执行权限：只读 · 允许读取网页');
  });
});

describe('schedulerLinesOf：不是 running 的那三档要求转告', () => {
  /*
   * **两支必须分得开。** 恒返回一行（只报状态、不要求转告）是这一格最容易的写法，
   * 而它正是这块能力最坏的失败方式的入口：模型读完一段中性的状态描述，天然会自己
   * 消化掉它、回一句"已经建好了"，于是"这条任务其实不会被执行"这个事实**在唯一
   * 说得出它的地方消失**。
   */
  it('running 那一档只报状态，不要求转告', () => {
    expect(schedulerLinesOf(RUNNING)).toEqual([`后台服务：${RUNNING.detail}`]);
  });

  it.each(['unavailable', 'stopped', 'unhealthy'] as const)(
    '%s 那一档多一行，明写要把上一句原样转告用户',
    (state) => {
      const status: AutomationSchedulerStatus = { state, detail: '这一档的措辞由探针给。' };

      const lines = schedulerLinesOf(status);

      expect({
        count: lines.length,
        detail: lines[0],
        asks: lines[1]?.includes('转告'),
      }).toEqual({ count: 2, detail: `后台服务：${status.detail}`, asks: true });
    },
  );
});

describe('taskReceiptOf：哪几行是有条件的', () => {
  /*
   * **两端都不设限时整行缺席**，不写一句"长期有效"占位：占位那句话与"确实设了区间"
   * 长得一样重，模型分不出哪一条是用户真的限定过的。
   */
  it('没设生效区间时，那一行整个不出现', () => {
    const output = taskReceiptOf({
      headline: '已创建。',
      task: taskOf(),
      nextEpochMs: null,
      scheduler: RUNNING,
      lifecycle: false,
    });

    /*
     * 断的是**有没有那一行**，不是"文本里出现过这四个字"：「下一次」那一行的
     * "已过生效区间末端"照样含着它，用 `includes` 这条断言会永远为真。
     */
    expect(output.split('\n').some((line) => line.startsWith('生效区间'))).toBe(false);
  });

  it.each([
    [
      { fromDate: '2026-09-01', untilDate: null },
      '生效区间：2026-09-01 至 不限（按 UTC 的日历日）。',
    ],
    [
      { fromDate: null, untilDate: '2026-12-31' },
      '生效区间：不限 至 2026-12-31（按 UTC 的日历日）。',
    ],
    [
      { fromDate: '2026-09-01', untilDate: '2026-12-31' },
      '生效区间：2026-09-01 至 2026-12-31（按 UTC 的日历日）。',
    ],
  ])('设了 %o 时，那一行报出两端与判定用的时区', (effectiveRange, line) => {
    const output = taskReceiptOf({
      headline: '已创建。',
      task: taskOf({ effectiveRange }),
      nextEpochMs: null,
      scheduler: RUNNING,
      lifecycle: false,
    });

    expect(output.split('\n').includes(line)).toBe(true);
  });

  /*
   * 语义契约那一段**只在明确要求时出现**：一次只改提示词的更新每次都复述一遍执行时机
   * 是噪音，而噪音会让真正要紧的那几行沉下去。反过来，建一条任务时它必须在。
   */
  it.each([true, false])('语义契约那一段跟着 lifecycle 走：%p', (lifecycle) => {
    const output = taskReceiptOf({
      headline: '已创建。',
      task: taskOf({ enabled: true }),
      nextEpochMs: null,
      scheduler: RUNNING,
      lifecycle,
    });

    expect(output.includes(AUTOMATION_LIFECYCLE_SCOPE)).toBe(lifecycle);
  });

  /** 未启用的那一条**必须自己说出来**：它与一条正常任务在回执上只差这一句。 */
  it.each([
    [false, true],
    [true, false],
  ])('enabled 是 %p 时，"一次都不会执行"那一句在不在：%p', (enabled, warned) => {
    const output = taskReceiptOf({
      headline: '已创建。',
      task: taskOf({ enabled }),
      nextEpochMs: null,
      scheduler: RUNNING,
      lifecycle: false,
    });

    expect(output.includes('一次都不会执行')).toBe(warned);
  });
});
