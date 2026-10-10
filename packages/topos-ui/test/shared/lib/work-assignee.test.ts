/**
 * **执行者分类的措辞与色调表认得新旧两套取值。**
 *
 * 工作项清单卡已由 owner 发描述符（硬切 C4），活动面板里过渡期的成员行也已随硬切 C6 迁出；
 * App 不再消费这两张表。它们仍住在本包、由工作项插件的展示措辞引用，归属随 D1 再定
 * （自 `@topos/app` 迁入：用例跟着模块走）。
 *
 * `topos-pluggable-core` D5 把成员这一支执行者改成了带命名空间的信封，`WorkItemView.assignee`
 * 取的是**派发键** `topos.team.member`；改造之前落盘的项重放出来仍是裸的 `member`。少认一套的
 * 现象**不是崩**：标签退回一个带点号的键、色调掉回中性。因此这条用例把**两个取值**一起钉住。
 */
import { describe, expect, it } from 'vitest';

import { assigneeToneOf } from '@/shared/lib/agent-identity.js';
import { assigneeLabelOf } from '@/shared/lib/process-names.js';

describe('执行者的线上取值换成了带命名空间的派发键', () => {
  it('新旧两套取值都认得出来：色调不掉回中性', () => {
    expect(assigneeToneOf('topos.team.member')).toBe(assigneeToneOf('member'));
    // 防空头支票：它们不是"都退回中性色"才相等的。
    expect(assigneeToneOf('topos.team.member')).not.toBe(assigneeToneOf(undefined));
  });

  it('这个键在措辞表上有人话，不会原样吐一个带点号的键', () => {
    const label = assigneeLabelOf('topos.team.member');

    expect(label !== undefined && !label.includes('topos.')).toBe(true);
    // 与旧值同一句话：老项重放出来不该换个说法。
    expect(label).toBe(assigneeLabelOf('member'));
    // 防空头支票：不是"都退回同一句兜底"才相等的。
    expect(label).not.toBe(assigneeLabelOf('job'));
  });
});
