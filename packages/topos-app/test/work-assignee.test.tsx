import { describe, expect, it } from 'vitest';
import { appPresentations } from '@/ui-extensions';
const assigneeToneOf = (key: string | undefined) =>
  key === undefined ? undefined : appPresentations.assignee(key)?.tone;
const assigneeLabelOf = (key: string) => appPresentations.assignee(key)?.label;
describe('执行者的线上取值换成了带命名空间的派发键', () => {
  it('新旧两套取值都认得出来：色调不掉回中性', () => {
    expect(assigneeToneOf('topos.subagent')).toBe(assigneeToneOf('subagent'));
    expect(assigneeToneOf('topos.team.member')).toBe(assigneeToneOf('member'));
    // 防空头支票：它们不是"都退回中性色"才相等的。
    expect(assigneeToneOf('topos.subagent')).not.toBe(assigneeToneOf(undefined));
    expect(assigneeToneOf('topos.team.member')).not.toBe(assigneeToneOf('topos.subagent'));
  });

  /**
   * **断言挪到了措辞表这一层，因为那张卡已经不是这两个键的落点了。**
   *
   * 这两支执行者的工作项在转录里不再建任务行（一项一张卡，由子代理卡 / 成员卡承担，
   * 见 `test/transcript-work-one-card.test.ts`），所以再拿 `TaskListCard` 去问
   * "标出来的是不是人话"，问的是一个渲染不出任何东西的输入——那是空转，不是绿灯。
   *
   * 但那条缺陷本身没消失：`assigneeLabelOf` 仍然是活跃条目浮坞显示这两档的唯一出口
   * （`ActiveDock.tsx`，那里的条目来自工作项树，两个派发键照样到得了）。判据因此落在
   * 这个函数上：**认不出的分类走"原样显示"兜底，于是屏幕上出现 `topos.subagent`
   * 这种东西**。断的是"给出来的那句话里没有那个键"，不是某句具体文案。
   */
  it('这两个键在措辞表上有人话，不会原样吐一个带点号的键', () => {
    const labels = ['topos.subagent', 'topos.team.member'].map((key) => assigneeLabelOf(key));

    expect(labels.every((label) => label !== undefined && !label.includes('topos.'))).toBe(true);
    // 与旧值同一句话：老项重放出来不该换个说法。
    expect(assigneeLabelOf('topos.subagent')).toBe(assigneeLabelOf('subagent'));
    expect(assigneeLabelOf('topos.team.member')).toBe(assigneeLabelOf('member'));
    // 防空头支票：两者不是"都退回同一句兜底"才相等的。
    expect(assigneeLabelOf('topos.subagent')).not.toBe(assigneeLabelOf('topos.team.member'));
  });
});
