// @vitest-environment jsdom
/**
 * **定时任务那三格日期：日历控件，且换算一次都不经过绝对时刻。**
 *
 * ## 时区那一半是这份用例真正在守的东西
 *
 * `fromDate` / `untilDate` / `onceDate` 落盘时是 `YYYY-MM-DD` 这样**日历上的一个日子**，
 * 由宿主按这条任务自己的时区去解释；「时区」是另一格控件，与这三格毫无关系。
 * 换算一旦经过一个绝对时刻（`new Date(text)`、`toISOString()`、`utc()`），
 * 东八区的用户选的 3 月 1 日会被存成 2 月 28 日——而屏幕上、文件里、日志里三处
 * 各自都"对"，没有任何一处会报错。
 *
 * 因此这里**在两个真实时区下各跑一遍**：一个在 UTC 以东、一个在以西。两个方向的
 * 错法不一样（`new Date('2026-03-01')` 只在西边翻车，`toISOString()` 只在东边翻车），
 * 单跑一边的话总有一种错法漏网，而漏网的那种在别人的机器上就是数据损坏。
 *
 * ## 控件形态那一半
 *
 * 判据落在**这一格是不是日历控件**（敲一串半截日期它认不认、整串确认了才不才交）上，
 * 不落在任何文案或类名上。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pickedDateTextOf, pickerDateOf } from '@/surface/model/automation-time.js';
import { AutomationDate } from '@/surface/ui/AutomationField.js';

afterEach(cleanup);

/** 一个在 UTC 以东、一个在以西。**两边都要跑**，理由见文件头。 */
const ZONES = ['Asia/Tokyo', 'America/New_York'] as const;

const original = process.env.TZ;
afterEach(() => {
  process.env.TZ = original;
});

describe.each(ZONES)('在 %s 这台机器上', (zone) => {
  beforeEach(() => {
    process.env.TZ = zone;
  });

  /**
   * **进去什么出来什么。** 这一条是整份用例的核心：把换算改成经绝对时刻的任何一种
   * 写法，两个时区里至少有一个当场红。
   */
  it('日期文本 → 控件的值 → 日期文本，一个字都不变', () => {
    const days = ['2026-01-01', '2026-03-01', '2026-06-15', '2026-12-31', '2028-02-29'];

    expect(days.map((day) => pickedDateTextOf(pickerDateOf(day)))).toEqual(days);
  });

  /**
   * **控件交出来的那一天读的是民用字段，不是它落在时间线上的哪一点。**
   *
   * 同一个日子的零点半与二十三点半必须交出同一个日期——经 `toISOString()` 的写法
   * 在这两个时刻里必有一个跨到隔壁那天去。
   */
  it('同一天里的两个时刻交出同一个日期', () => {
    const early = pickerDateOf('2026-03-01')?.hour(0).minute(30) ?? null;
    const late = pickerDateOf('2026-03-01')?.hour(23).minute(30) ?? null;

    expect([pickedDateTextOf(early), pickedDateTextOf(late)]).toEqual(['2026-03-01', '2026-03-01']);
  });
});

describe('认不出来的那一格', () => {
  /**
   * 一份手工改坏的任务文档带着 `2026-02-30` 这种日子。**控件显示不出它**（本来就没有
   * 这一天），因此这里交回"没选中"——而那条挡着保存的反馈由校验层去说，它会把原值
   * 摆进消息里。**不许自作主张挑一个邻近的日子**：那就是把用户没碰过的一格悄悄改掉。
   */
  it('不存在的日子交回"没选中"，不四舍五入到隔壁那天', () => {
    expect(pickerDateOf('2026-02-30')).toBeNull();
    expect(pickerDateOf('不是日期')).toBeNull();
    expect(pickerDateOf('')).toBeNull();
  });

  it('没选中时交回空串——那正是"这一端不设限"', () => {
    expect(pickedDateTextOf(null)).toBe('');
    expect(pickedDateTextOf(undefined)).toBe('');
  });
});

function Harness(props: { initial: string }) {
  const [value, setValue] = useState(props.initial);
  return (
    <div>
      <AutomationDate hook="data-probe-date" label="日期" value={value} onPick={setValue} />
      <span data-probe-out="true">{value}</span>
    </div>
  );
}

describe('这一格是日历，不是自由文本框', () => {
  /**
   * **文本框会当场把敲进去的每一个字交出去**（受控输入的语义就是这样）；日历要等到
   * 那一串真的解析成一个日子才交。这条差别是"这一格换成了日历"最直接的可观测后果，
   * 换回 `<Input>` 它当场红。
   */
  it('敲到一半的半截日期不会被当成值交出去', () => {
    const view = render(<Harness initial="" />);
    const input = view.container.querySelector('[data-probe-date]') as HTMLInputElement;

    fireEvent.mouseDown(input);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '2026-0' } });

    expect(view.container.querySelector('[data-probe-out]')?.textContent).toBe('');
  });

  it('一整串合法日期确认之后才落进草稿', () => {
    const view = render(<Harness initial="" />);
    const input = view.container.querySelector('[data-probe-date]') as HTMLInputElement;

    fireEvent.mouseDown(input);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '2026-03-02' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });

    expect(view.container.querySelector('[data-probe-out]')?.textContent).toBe('2026-03-02');
  });

  /**
   * **打开一条已有的任务时，那一格要显示得出盘上那个日子。**
   *
   * 这是受控那一半：`value` 不接上去的话，编辑页每次打开都是一格空日期，
   * 而用户"打开又保存"一次就把自己的生效区间清空了——盘上、屏幕上都不会有一个字。
   */
  it('草稿里已有的日期在控件里显示得出来', () => {
    const view = render(<Harness initial="2026-03-02" />);
    const input = view.container.querySelector('[data-probe-date]') as HTMLInputElement;

    expect(input.value).toBe('2026-03-02');
  });
});
