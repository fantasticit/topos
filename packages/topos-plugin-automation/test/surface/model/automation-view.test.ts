// @vitest-environment jsdom
/**
 * 定时任务在界面上的**数据形状与说法**。
 *
 * 这一层是纯函数：把宿主 `automation.*` 回执里的机器事实翻成屏幕上的一行字。
 * 它单独成模块（而不是塞进组件）有两条理由：
 *
 *  1. **触发形态的说法只能有一份。** 「每周一 09:00」这句话会同时出现在任务列表、
 *     编辑页与运行记录里；照抄三份的后果是同一条任务在三个地方是三种说法，
 *     而三份实现各自都"对"，没有任何一处会报错。
 *  2. **时区必须显式喂进来。** 落盘的是 epoch 毫秒（`automation/types.ts` 头注释里
 *     写了为什么），本地时刻是**算出来的**；不喂时区就会退回跑这段代码的那台机器的
 *     时区，于是一条「纽约时间九点」的任务在北京的屏幕上写着「22:00」。
 */
import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_APPROVED_MODES,
  AUTOMATION_APPROVED_MODE_OPTIONS,
} from '@/surface/model/automation-draft.js';

import {
  approvedModeLabelOf,
  emptyAutomation,
  nextRunTextOf,
  runStatusLabelOf,
  triggerTextOf,
  type AutomationTrigger,
} from '@/surface/model/automation-view.js';

/** 2026-09-01 09:00Z。用例一律钉 UTC，免得同一份断言在两台机器上是两个含义。 */
const SEP1_0900Z = Date.UTC(2026, 8, 1, 9, 0);

const daily: AutomationTrigger = {
  kind: 'calendar',
  cadence: { unit: 'daily' },
  at: { hour: 9, minute: 0 },
};

describe('触发形态说成人话', () => {
  it('每天：说得出那个本地时刻，且补零', () => {
    expect(triggerTextOf(daily, 'UTC')).toBe('每天 09:00');
  });

  it('每周：说得出是周几，不是一个数字', () => {
    expect(
      triggerTextOf(
        { kind: 'calendar', cadence: { unit: 'weekly', weekday: 1 }, at: { hour: 9, minute: 5 } },
        'UTC',
      ),
    ).toBe('每周一 09:05');
  });

  /**
   * **越界的那一格不许被画成任何一个具体的星期几。**
   *
   * 判据刻意不落在"它说了哪句话"上（措辞改一次就会误红，`control/rules/user-facing-copy.md`
   * 末节明写不许用断言文案来守文案），而落在**这一句与那七句都不是同一句**：
   * 实现里那个 `?? WEEKDAYS[0]` 一回来，越界值就与 `weekday: 0` 逐字相同，这条当场红。
   *
   * 先断七句两两不同，是免得判据自己塌掉——七句要是合成了一句，`not.toContain`
   * 就成了一条永远绿的空话。
   */
  it('每周：星期认不出时不猜一个，与那七天都不是同一句', () => {
    const said = (weekday: number): string =>
      triggerTextOf(
        { kind: 'calendar', cadence: { unit: 'weekly', weekday }, at: { hour: 9, minute: 5 } },
        'UTC',
      );
    const week = [0, 1, 2, 3, 4, 5, 6].map(said);

    expect(new Set(week).size).toBe(7);
    expect(week).not.toContain(said(7));
    expect(week).not.toContain(said(-1));
  });

  it('每月：说得出是几号', () => {
    expect(
      triggerTextOf(
        {
          kind: 'calendar',
          cadence: { unit: 'monthly', dayOfMonth: 1 },
          at: { hour: 18, minute: 30 },
        },
        'UTC',
      ),
    ).toBe('每月 1 日 18:30');
  });

  it('间隔：分钟与小时是两种说法，不合成一种', () => {
    expect(triggerTextOf({ kind: 'interval', every: 30, unit: 'minutes' }, 'UTC')).toBe(
      '每 30 分钟',
    );
    expect(triggerTextOf({ kind: 'interval', every: 2, unit: 'hours' }, 'UTC')).toBe('每 2 小时');
  });

  /**
   * **单次任务的时刻按任务自己的时区解释。**
   *
   * 同一个绝对时刻在两个时区下是两个本地时刻。写死本机时区的实现在这条上会红——
   * 而这正是"一条纽约时间的任务在北京屏幕上写着别的时刻"那个 bug 的形状。
   */
  it('单次：按传进来的时区解释，不按跑这段代码的机器', () => {
    const once: AutomationTrigger = { kind: 'once', atEpochMs: SEP1_0900Z };

    expect(triggerTextOf(once, 'UTC')).toBe('2026-09-01 09:00，仅一次');
    expect(triggerTextOf(once, 'Asia/Shanghai')).toBe('2026-09-01 17:00，仅一次');
  });

  /**
   * 时区名拼错时**不许当场炸掉整页**。
   *
   * `Intl.DateTimeFormat` 对不认识的时区名抛 `RangeError`，而这一串来自盘上一份
   * 用户手工改得动的 JSON——一次拼写错误让整个「定时任务」白屏，是最难查的那种。
   */
  it('时区名不认识时仍答得出同一种形状的一句话', () => {
    const said = triggerTextOf({ kind: 'once', atEpochMs: SEP1_0900Z }, 'Asia/Shangahi');

    expect(said.endsWith('，仅一次')).toBe(true);
  });
});

describe('下一次什么时候：四档互相分得开', () => {
  it('已排定的那一档报得出时刻', () => {
    expect(nextRunTextOf({ state: 'scheduled', atEpochMs: SEP1_0900Z }, 'UTC')).toBe(
      '2026-09-01 09:00',
    );
  });

  it('停用 / 不会再有 / 说不上来，三档各是一句不同的话', () => {
    const said = [
      nextRunTextOf({ state: 'disabled' }, 'UTC'),
      nextRunTextOf({ state: 'exhausted' }, 'UTC'),
      nextRunTextOf({ state: 'unknown' }, 'UTC'),
    ];

    expect(new Set(said).size).toBe(3);
    expect(said.every((one) => one.length > 0)).toBe(true);
  });
});

describe('结局与权限档：每一档在屏幕上都有自己的说法', () => {
  it('四种结局互不相同，且"跳过"不是空白', () => {
    const said = (['claimed', 'succeeded', 'failed', 'skipped'] as const).map(runStatusLabelOf);

    expect(new Set(said).size).toBe(4);
    expect(said.every((one) => one.length > 0)).toBe(true);
  });

  it('两档预先批准分得开', () => {
    expect(approvedModeLabelOf('read-only')).not.toBe(approvedModeLabelOf('workspace-write'));
  });

  it('编辑页与列表卡片使用同一档名称', () => {
    for (const mode of AUTOMATION_APPROVED_MODES) {
      const inEditor = AUTOMATION_APPROVED_MODE_OPTIONS.find((one) => one.value === mode)?.label;
      expect(inEditor).toBe(approvedModeLabelOf(mode));
    }
  });
});

describe('空快照', () => {
  /**
   * **缺省是"说不上来"，不是"没在跑"，更不是"在跑"。**
   *
   * 这一条是本轮最要紧的默认值：一份还没问过宿主的状态如果缺省成 `running`，
   * 界面就会在什么都不知道的时候画出一屏"任务会按时执行"，而那是假的。
   */
  it('还没问过宿主时，后台服务那一格是"说不上来"', () => {
    const empty = emptyAutomation();

    expect(empty.service.state).toBe('unknown');
    expect([empty.tasks.length, empty.runs.length, empty.error]).toEqual([0, 0, '']);
  });
});
