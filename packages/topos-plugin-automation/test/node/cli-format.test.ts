/**
 * `topos automation` 在终端上**每一行的字**（`node/cli-format.ts`）。
 *
 * ## 为什么这一份单独存在
 *
 * `automation-command.test.ts` 守的是命令那一层：退出码、盘上那份文档变没变、"下一步"
 * 点名的命令真不真的存在。它刻意不断措辞（`rules/user-facing-copy.md` 末段）。
 * 于是渲染这一层的每一处分岔——星期表的下标、"不再执行"那一档、生效期整行的缺席、
 * 运行记录的截断与倒序、四种结局的中文名——**一条都没有覆盖**。
 *
 * 那些分岔不是文案，是**事实**：星期表转一位，用户读到的是"每周一"、任务在周日跑；
 * "不再执行"那一档不说，一条永远不会再跑的任务在屏幕上与一条明天就跑的长得一样。
 * 本文件断到字面，断的正是这一半。
 *
 * ## 它与插件包那份回执是两份，不是抄了一份
 *
 * 理由写在被测文件的头上：那一份里有"请把上面这一句原样转告用户"这类只对模型成立的
 * 话。两份的分岔本身也进了断言——同一条单次任务，这里说"运行一次"，那里说"只运行
 * 一次"；不是笔误，是两个读者。
 */
import { describe, expect, it } from 'vitest';

import type {
  AutomationRunRecord,
  AutomationRunStatus,
  AutomationTask,
  AutomationTrigger,
} from '@topos/plugin-automation';

import {
  MAX_LISTED_FAILURES,
  describeTrigger,
  failureLinesOf,
  localStampOf,
  runLinesOf,
  taskDetailLinesOf,
  taskLinesOf,
} from '@/node/cli-format.js';

const HOST_TZ = 'UTC';

const DAILY_AT_NINE: AutomationTrigger = {
  kind: 'calendar',
  cadence: { unit: 'daily' },
  at: { hour: 9, minute: 5 },
};

function taskOf(fields: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily-digest',
    name: '每日晨报',
    enabled: false,
    workspaceId: 'ws-1',
    prompt: '读一遍昨天的提交。',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: HOST_TZ,
    graceSeconds: 900,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: DAILY_AT_NINE,
    ...fields,
  };
}

function runOf(status: AutomationRunStatus, at: number, detail?: string): AutomationRunRecord {
  return {
    taskId: 'daily-digest',
    windowKey: `w-${String(at)}`,
    at,
    status,
    ...(detail === undefined ? {} : { detail }),
    task: taskOf(),
  };
}

describe('localStampOf：绝对时刻 → 那个时区里的墙钟', () => {
  /*
   * **午夜那一格是一条明写下来的裁决**（`hourCycle: 'h23'`）：`hour12: false` 在部分
   * ICU 上把本地 00:00 格式化成 `24`，那个时刻就被读成第二天。这条钉的是"零点显示成
   * 0 时"——终端上写着 `2026-09-02 00:00` 而任务在 `09-01` 跑，用户没有任何办法自己
   * 发现这件事。
   */
  it('本地午夜是 00:00，不是 12:00 也不是 24:00', () => {
    expect(localStampOf(Date.UTC(2026, 8, 1, 16, 0, 0), 'Asia/Shanghai')).toBe('2026-09-02 00:00');
  });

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

describe('describeTrigger：三种执行时间各一句话', () => {
  it('运行一次那一档：报的是任务时区里的墙钟，措辞与给模型那份刻意不同', () => {
    const trigger: AutomationTrigger = { kind: 'once', atEpochMs: Date.UTC(2026, 8, 2, 1, 30) };

    expect(describeTrigger(trigger, 'Asia/Shanghai')).toBe('2026-09-02 09:30 运行一次');
  });

  it.each([
    [30, 'minutes', '每 30 分钟'],
    [2, 'hours', '每 2 小时'],
  ] as const)('按间隔那一档：每 %i %s', (every, unit, text) => {
    expect(describeTrigger({ kind: 'interval', every, unit, anchorEpochMs: 0 }, HOST_TZ)).toBe(
      text,
    );
  });

  it('按日历、每天那一档', () => {
    expect(describeTrigger(DAILY_AT_NINE, HOST_TZ)).toBe('每天 09:05');
  });

  it('按日历、每月那一档', () => {
    const trigger: AutomationTrigger = {
      kind: 'calendar',
      cadence: { unit: 'monthly', dayOfMonth: 15 },
      at: { hour: 0, minute: 0 },
    };

    expect(describeTrigger(trigger, HOST_TZ)).toBe('每月 15 日 00:00');
  });

  /*
   * **整张星期表一次钉死。** `weekday` 是 0（周日）到 6（周六），下标就是它自己；
   * 只验一天的话，整张表转一位能让七天里的六天错，而那条用例照样绿。
   */
  it('按日历、每周那一档：七个下标逐个对上', () => {
    const named = ([0, 1, 2, 3, 4, 5, 6] as const).map((weekday) =>
      describeTrigger(
        { kind: 'calendar', cadence: { unit: 'weekly', weekday }, at: { hour: 7, minute: 0 } },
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

/** 第三行（「下一次执行」那一行）。空串与缺席都当空串，免得断言里到处 `?? ''`。 */
const lines2Of = (lines: readonly string[]): string => lines[2] ?? '';

describe('taskLinesOf：列表里一条任务占的四行', () => {
  it('下一次执行算得出来时，报的是任务自己时区里的那个墙钟', () => {
    const at = Date.UTC(2026, 8, 2, 1, 5);

    const shanghai = taskLinesOf(taskOf({ timeZone: 'Asia/Shanghai' }), at);
    const utc = taskLinesOf(taskOf({ timeZone: 'UTC' }), at);

    /*
     * **判据是"用了哪个时区"，不是那一整行长什么样。**
     *
     * 断整句（含「下一次执行：」这个标签与两个空格的缩进）会让一次纯排版调整误红，
     * 而 `rules/user-facing-copy.md` 要的是守结构不守文案。真正要守的事实有两半：
     * 那个墙钟是**任务自己时区**里的（09:05 而不是 01:05），以及换个时区它真的会变
     * ——后者是对拍，一个把 `task.timeZone` 忽略掉、一律用宿主时区的实现，只断前半
     * 是抓不住的（在一台恰好是东八区的机器上两者相同）。
     */
    expect(lines2Of(shanghai)).toContain('09:05');
    expect(lines2Of(shanghai)).not.toBe(lines2Of(utc));
  });

  /*
   * **"不再执行"必须说出口。** 留空或写一句含糊的话，用户看到的是一条"建好了"的任务
   * ——它与一条明天就会跑的任务在屏幕上长得一模一样，而它一次都不会再跑了。
   */
  it('此后不会再有触发时，那一行明说不再执行', () => {
    const lines = taskLinesOf(taskOf(), null);

    expect(lines[2]?.includes('不再执行')).toBe(true);
  });

  it('四行，启用与否、工作区、执行权限各占一格', () => {
    const lines = taskLinesOf(taskOf({ enabled: true, approvedMode: 'workspace-write' }), null);

    /*
     * 断的是**每一格的事实在不在**（标识、名称、启用状态、工作区、档名），不是那两行
     * 逐字长什么样：列宽与分隔符怎么调都不该让这条红，而少了任何一格都必须红。
     */
    const has = (line: string | undefined, ...parts: readonly string[]): boolean =>
      parts.every((part) => line?.includes(part) === true);

    expect({
      count: lines.length,
      head: has(lines[0], 'daily-digest', '每日晨报', '已启用'),
      tail: has(lines[3], 'ws-1', '可写入工作区'),
    }).toEqual({ count: 4, head: true, tail: true });
  });

  it('开启「允许读取网页」时执行权限那一格注明；关闭时不注明', () => {
    const on = taskLinesOf(taskOf({ networkRead: true }), null);
    const off = taskLinesOf(taskOf({ networkRead: false }), null);

    expect([on[3]?.includes('允许读取网页'), off[3]?.includes('允许读取网页')]).toEqual([
      true,
      false,
    ]);
  });

  it('没指定工作区时那一格明说未指定，而不是留一段空白', () => {
    const lines = taskLinesOf(taskOf({ workspaceId: undefined }), null);

    // 同上：这一格要守的是"明说未指定"而不是留白，不是那一行的排版。
    expect(lines[3]).toContain('未指定');
  });
});

describe('taskDetailLinesOf：show 比列表多出来的几行', () => {
  /** 两端都不设限时**整行缺席**，不写一句"长期有效"占位。 */
  it('没设生效期时那一行整个不出现', () => {
    const lines = taskDetailLinesOf(taskOf());

    expect(lines.some((line) => line.includes('生效期'))).toBe(false);
  });

  it.each([
    [{ fromDate: '2026-09-01', untilDate: null }, '  生效期：2026-09-01 至 不限（按 UTC 的日期）'],
    [{ fromDate: null, untilDate: '2026-12-31' }, '  生效期：不限 至 2026-12-31（按 UTC 的日期）'],
  ])('设了 %o 时，那一行报出两端与判定用的时区', (effectiveRange, line) => {
    const lines = taskDetailLinesOf(taskOf({ effectiveRange }));

    expect(lines[0]).toBe(line);
  });

  /** 多行指令逐行缩进：不缩进的话，正文里以标识开头的一行会被读成下一条任务。 */
  it('允许迟到那一行带上单位与后果，执行指令逐行缩进', () => {
    const lines = taskDetailLinesOf(taskOf({ prompt: '第一行\n第二行' }));

    expect(lines).toEqual([
      '  允许迟到：900 秒（超过之后本次不再补执行）',
      '  执行指令：',
      '    第一行',
      '    第二行',
    ]);
  });
});

describe('runLinesOf：最近几次的执行记录', () => {
  /*
   * **一条都没有时也要说一句。** 空白会被读成"它跑过而且一切正常"，而真相多半是它
   * 一次都还没到过点、或者后台服务从来没运行过——那两件事都要求用户做点什么。
   */
  it('一条记录都没有时明说暂无，不留空白', () => {
    expect(runLinesOf([], HOST_TZ, 3)).toEqual(['  执行记录：暂无']);
  });

  /*
   * 三件事一次钉住：**倒序**（最近的排最前，否则用户看到的头一条是一年前的）、
   * **截断**（只取 limit 条），以及标题里**两个数都在**——只报"最近 2 次"而不报总数，
   * 用户会以为这条任务一共就跑过两次。
   */
  it('倒序取最近 limit 条，标题里同时报出取了几条与一共几条', () => {
    const runs = [
      runOf('succeeded', Date.UTC(2026, 8, 1, 0, 0)),
      runOf('failed', Date.UTC(2026, 8, 2, 0, 0)),
      runOf('skipped', Date.UTC(2026, 8, 3, 0, 0)),
    ];

    expect(runLinesOf(runs, HOST_TZ, 2)).toEqual([
      '  执行记录（最近 2 次，共 3 次）：',
      '    2026-09-03 00:00  已跳过',
      '    2026-09-02 00:00  执行出错',
    ]);
  });

  /** 四种结局各有自己的中文名。合并任意两档，用户就分不出"跳过了"与"出错了"。 */
  it('四种结局的名字互不相同，且逐个对得上', () => {
    const at = Date.UTC(2026, 8, 1, 0, 0);
    const named = (['claimed', 'succeeded', 'failed', 'skipped'] as const).map(
      (status) => runLinesOf([runOf(status, at)], HOST_TZ, 1)[1],
    );

    expect(named).toEqual([
      '    2026-09-01 00:00  已提交',
      '    2026-09-01 00:00  已完成',
      '    2026-09-01 00:00  执行出错',
      '    2026-09-01 00:00  已跳过',
    ]);
  });

  it('带说明的那一条把说明接在结局后面，不带的那一条不留多余空格', () => {
    const at = Date.UTC(2026, 8, 1, 0, 0);

    expect({
      with: runLinesOf([runOf('skipped', at, '后台服务当时未运行。')], HOST_TZ, 1)[1],
      without: runLinesOf([runOf('skipped', at)], HOST_TZ, 1)[1],
    }).toEqual({
      with: '    2026-09-01 00:00  已跳过  后台服务当时未运行。',
      without: '    2026-09-01 00:00  已跳过',
    });
  });
});

describe('failureLinesOf：读不回来的那几份如实列出来', () => {
  /** 一条都没有时**整段缺席**：一句"没有读不回来的任务"是噪音，而噪音会淹掉真的有的时候。 */
  it('一份都没有时不出现任何一行', () => {
    expect(failureLinesOf([])).toEqual([]);
  });

  /*
   * **从清单上消失才是最坏的那种**：用户看到的是一份短了一条的列表，而那一条仍在盘上、
   * 仍然不会被执行。所以这几行必须带上文件位置（他唯一照得着修的东西）与原始错误。
   */
  it('列出条数、标识、文件位置与那条错自己的话', () => {
    const lines = failureLinesOf([
      {
        taskId: 'broken',
        key: 'users/local/automation/tasks/broken.json',
        error: new Error('不是合法 JSON'),
      },
    ]);

    expect(lines).toEqual([
      '另有 1 份定时任务无法读取，它们不会被执行：',
      '  broken（users/local/automation/tasks/broken.json）：不是合法 JSON',
    ]);
  });

  /** 抛出来的不是 `Error` 时也得说得出一句话，不能变成 `[object Object]` 之外的空白。 */
  it('抛出来的不是 Error 时照样报得出内容', () => {
    const lines = failureLinesOf([{ taskId: 'odd', key: 'k', error: '一段裸字符串' }]);

    // 守的是"那段内容出得来"（标识、键、原文三样），不是行首那两个空格。
    expect(lines[1]).toContain('一段裸字符串');
    expect(lines[1]).toContain('odd');
  });

  /*
   * **份数没有任何结构性上界。** 一次同步冲突、一次手滑的批量替换、一次半截写入，
   * 都能把整个任务目录变成"读不回来"，而这几行原样打在终端上会把它前面那些
   * （用户真正在找的那条任务）冲出滚屏。`runLinesOf` 早就为同一件事截过断，
   * 而且立了这里照抄的规矩：**截了就要把两个数都报出来**。
   */
  const brokenOf = (count: number): readonly { taskId: string; key: string; error: unknown }[] =>
    Array.from({ length: count }, (_ignored, index) => ({
      taskId: `b${String(index)}`,
      key: `users/local/automation/tasks/b${String(index)}.json`,
      error: new Error('不是合法 JSON'),
    }));

  it('份数不超过上限时一份不少，也不多出一行交代', () => {
    const lines = failureLinesOf(brokenOf(MAX_LISTED_FAILURES));

    expect(lines).toHaveLength(MAX_LISTED_FAILURES + 1);
  });

  /*
   * 三格：明细真的截住了；头一行同时报出**一共多少份**与**这里列了几份**；
   * 末一行报得出剩下多少份、以及去哪儿找它们——截断而不给去处，等于让用户自己
   * 去猜那几份在哪。
   */
  it('超过上限时只列上限那么多，并报出总份数、列了几份、其余的在哪儿', () => {
    const many = MAX_LISTED_FAILURES + 3;

    const lines = failureLinesOf(brokenOf(many));

    expect({
      count: lines.length,
      total: lines[0]?.includes(`另有 ${String(many)} 份`),
      shown: lines[0]?.includes(`其中 ${String(MAX_LISTED_FAILURES)} 份`),
      rest: lines.at(-1)?.includes(`其余 ${String(many - MAX_LISTED_FAILURES)} 份`),
      where: lines.at(-1)?.includes('同一个目录'),
    }).toEqual({
      count: MAX_LISTED_FAILURES + 2,
      total: true,
      shown: true,
      rest: true,
      where: true,
    });
  });
});
