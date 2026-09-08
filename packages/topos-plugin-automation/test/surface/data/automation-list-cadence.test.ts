// @vitest-environment jsdom
/**
 * 列表这一层的**节律与时刻**（`asAutomationTasks` → `asTrigger` → `asCadence`）。
 *
 * 这一份钉的是同一条规矩的两个方向，而它们极容易被写成同一个方向：
 *
 *  1. **这一层不发明值。** 宿主没给、或给了个读不出的形状时，退回一个"看着合法"的
 *     值（周日 / 每月 1 日 / 00:00 / 每天）就是替宿主编了一句它没说过的话，而下游
 *     此后**没有任何办法**把它与用户真选的那个答案分开。
 *  2. **这一层也不越权判范围。** 宿主给了个数字、只是超出闭集（`weekday: 9`）时，
 *     原样往下传——显示层据它给出"这一格认不出"，编辑页据它把那一格标红。这条路
 *     用户走得通，而"整条不摆出来"这条他走不通。
 *
 * **`0` 是这两条之间最窄的那道缝**：周日是用户真选得出的答案，把它与"读不出"混为
 * 一谈，等于把这一层的老毛病换个方向再犯一次。
 */
import { describe, expect, it } from 'vitest';

import { asAutomationTasks } from '@/surface/data/automation-commands.js';
import type { AutomationCadence } from '@/surface/model/automation-view.js';

/** 一行列表回执，触发形态由用例给。其余字段一律取合法值，免得别的格子先把行拒掉。 */
function rowWith(trigger: unknown): unknown {
  return {
    task: {
      taskId: 'daily-report',
      name: '每日晨报',
      enabled: true,
      timeZone: 'Asia/Shanghai',
      approvedMode: 'read-only',
      trigger,
    },
    nextRun: { state: 'unknown' },
  };
}

function calendarRow(cadence: unknown, at: unknown = { hour: 9, minute: 30 }): unknown {
  return rowWith({ kind: 'calendar', cadence, at });
}

/** 这一行到底进没进列表；进了的话，它的节律那一格是什么。 */
function cadenceOf(row: unknown): AutomationCadence | 'dropped' {
  const [task] = asAutomationTasks([row]);
  if (task === undefined || task.trigger.kind !== 'calendar') {
    return 'dropped';
  }
  return task.trigger.cadence;
}

function timeOf(row: unknown): { hour: number; minute: number } | 'dropped' {
  const [task] = asAutomationTasks([row]);
  if (task === undefined || task.trigger.kind !== 'calendar') {
    return 'dropped';
  }
  return { hour: task.trigger.at.hour, minute: task.trigger.at.minute };
}

describe('一周里的那一天：读不出不许猜，越界不许拦', () => {
  /** **最窄的那道缝**：0 是周日，是用户真选得出的答案，不是"这一格空着"。 */
  it('周日（0）原样收下', () => {
    expect(cadenceOf(calendarRow({ unit: 'weekly', weekday: 0 }))).toEqual({
      unit: 'weekly',
      weekday: 0,
    });
  });

  it.each([
    ['整格缺席', { unit: 'weekly' }],
    ['写成了一个词', { unit: 'weekly', weekday: '周一' }],
    ['写成了 null', { unit: 'weekly', weekday: null }],
  ])('%s 时这一行不摆出来，而不是变成周日', (_case, cadence) => {
    expect(cadenceOf(calendarRow(cadence))).toBe('dropped');
  });

  /**
   * 越界**但确实是个数字**的那一天原样往下传：显示层（`weeklyTextOf`）与编辑页
   * （`collectCadenceIssues`）都说得出"这一格认不出"，用户据此打得开、改得了。
   * 在这一层把它拦成"没有这条任务"，那两条路就都没得走了。
   */
  it.each([9, -1, 6.5])('越界的 %s 原样往下传，交给下游去说它认不出', (weekday) => {
    expect(cadenceOf(calendarRow({ unit: 'weekly', weekday }))).toEqual({
      unit: 'weekly',
      weekday,
    });
  });
});

describe('每月的那一天：同一条规矩', () => {
  it('1 号是用户真选得出的答案，原样收下', () => {
    expect(cadenceOf(calendarRow({ unit: 'monthly', dayOfMonth: 1 }))).toEqual({
      unit: 'monthly',
      dayOfMonth: 1,
    });
  });

  it.each([
    ['整格缺席', { unit: 'monthly' }],
    ['写成了字符串', { unit: 'monthly', dayOfMonth: '15' }],
  ])('%s 时这一行不摆出来，而不是变成每月 1 日', (_case, cadence) => {
    expect(cadenceOf(calendarRow(cadence))).toBe('dropped');
  });

  it('越界的 99 原样往下传', () => {
    expect(cadenceOf(calendarRow({ unit: 'monthly', dayOfMonth: 99 }))).toEqual({
      unit: 'monthly',
      dayOfMonth: 99,
    });
  });
});

describe('节律单位：认不出的一律不摆，不许缺省成「每天」', () => {
  it('明写 daily 才是每天', () => {
    expect(cadenceOf(calendarRow({ unit: 'daily' }))).toEqual({ unit: 'daily' });
  });

  it.each([
    ['宿主日后多的那一档', { unit: 'yearly' }],
    ['整格缺席', {}],
    ['压根不是对象', 'daily'],
  ])('%s 时这一行不摆出来', (_case, cadence) => {
    expect(cadenceOf(calendarRow(cadence))).toBe('dropped');
  });
});

describe('触发时刻：读不出不许变成 00:00', () => {
  /** 午夜是用户真选得出的时刻，与"这一格读不出"必须分得开。 */
  it('0 点 0 分原样收下', () => {
    expect(timeOf(calendarRow({ unit: 'daily' }, { hour: 0, minute: 0 }))).toEqual({
      hour: 0,
      minute: 0,
    });
  });

  it.each([
    ['整格是空的', {}],
    ['整格是 null', null],
    ['只有小时', { hour: 9 }],
    ['只有分钟', { minute: 30 }],
    ['写成了字符串', { hour: '09', minute: '30' }],
  ])('%s 时这一行不摆出来', (_case, at) => {
    expect(timeOf(calendarRow({ unit: 'daily' }, at))).toBe('dropped');
  });

  it('越界的时刻原样往下传', () => {
    expect(timeOf(calendarRow({ unit: 'daily' }, { hour: 99, minute: -1 }))).toEqual({
      hour: 99,
      minute: -1,
    });
  });
});

describe('另外两种触发形态没被这次收紧碰到', () => {
  it('interval 与 once 照常进列表', () => {
    const rows = [
      rowWith({ kind: 'interval', every: 30, unit: 'minutes' }),
      rowWith({ kind: 'once', atEpochMs: Date.UTC(2026, 8, 1, 9) }),
    ];
    expect(asAutomationTasks(rows).map((one) => one.trigger.kind)).toEqual(['interval', 'once']);
  });
});
