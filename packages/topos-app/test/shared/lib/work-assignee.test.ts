/**
 * **执行者分类的措辞与色调表认得新旧两套取值。**
 *
 * 工作项清单卡已由 owner 发描述符（硬切 C4），清单上的工作项规则归工作项插件
 * 自己的用例。这里剩下的是平台过渡期仍在用的两张表：活动面板里子代理 / 团队成员那两类行
 * （`active-dock-legacy.ts`）显示执行者徽章，取的就是这两张表。
 *
 * `topos-pluggable-core` D5 把 `subagent` / `member` 两支执行者改成了带命名空间的信封，
 * `WorkItemView.assignee` 取的是**派发键**，于是新写入的项报 `topos.subagent` /
 * `topos.team.member`；改造之前落盘的项重放出来仍是裸的 `subagent` / `member`。少认一套的
 * 现象**不是崩**：标签退回一个带点号的键、色调掉回中性。因此这条用例把**四个取值**一起钉住。
 */
import { describe, expect, it } from 'vitest';

import { assigneeToneOf } from '@/shared/lib/agent-identity.js';
import { assigneeLabelOf } from '@/shared/lib/process-names.js';

describe('执行者的线上取值换成了带命名空间的派发键', () => {
  it('新旧两套取值都认得出来：色调不掉回中性', () => {
    expect(assigneeToneOf('topos.subagent')).toBe(assigneeToneOf('subagent'));
    expect(assigneeToneOf('topos.team.member')).toBe(assigneeToneOf('member'));
    // 防空头支票：它们不是"都退回中性色"才相等的。
    expect(assigneeToneOf('topos.subagent')).not.toBe(assigneeToneOf(undefined));
    expect(assigneeToneOf('topos.team.member')).not.toBe(assigneeToneOf('topos.subagent'));
  });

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
