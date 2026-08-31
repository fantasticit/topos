/**
 * **名册上的「成员」不是「子代理」。**
 *
 * 两者不是同一种东西：子代理是一次性的上下文防火墙（匿名、结论直接回给父代理），
 * 成员是团里的长期身份（具名、受编排权约束、结论走黑板）。混成一堆，用户就再也
 * 分不出屏幕上这一位是哪一种。
 *
 * 转录里两者**各画各的**：成员归进那一次派活的黑板卡（名册 + 留言），子代理仍是
 * 它自己那张过程卡。每条用例的行里两种都有：只有成员时，"成员没混进子代理那段"
 * 在"压根没有子代理"的情况下也成立，那是一条假绿。
 *
 * 判据是结构（名册段、成员名 / 专家两个字段都在）与"没有裸标识上屏"，不断言静态文案。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { expertIdentityOf, memberIdentityOf, toneOfName } from '@topos/plugin-subagent/ui';
import { TranscriptPane } from '@/AppTranscript.js';
import { processState } from '@/process-names.js';
import { membersOf, signerIdentityOf, type MemberView } from '@topos/plugin-team/ui';
import { applyFrame, emptyTranscript, type TranscriptState } from '@/transcript-model.js';

afterEach(() => {
  cleanup();
});

/** 工作项标识：**不透明，写给模型看的**。它一个字符都不该出现在屏幕上。 */
const WORK_ITEM_ID = 'wi-1391874d-6d2c';

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function transcript(): TranscriptState {
  return [
    { type: 'subagent.started', id: 'sa-1', expert: 'researcher', task: '查端点定价' },
    {
      type: 'member.started',
      member: '阿岚',
      workItemId: WORK_ITEM_ID,
      expert: 'researcher',
      task: '把协议闸门核一遍',
    },
    {
      type: 'member.started',
      member: '小满',
      workItemId: 'wi-77ab04',
      expert: 'researcher',
      task: '核对数据来源',
    },
    {
      type: 'member.report',
      member: '小满',
      workItemId: 'wi-77ab04',
      status: 'completed',
      summary: '数据来源都对得上',
    },
    { type: 'message.delta', channel: 'answer', text: '既不是成员也不是子代理' },
  ].reduce(
    (state, event, index) =>
      applyFrame(state, {
        v: 1,
        runId: 'r',
        seq: index + 1,
        ts: index + 1,
        kind: 'event',
        event,
      } as never),
    emptyTranscript(),
  );
}

function memberRows(): readonly MemberView[] {
  return transcript()
    .rows.filter((row) => row.extensionOwner === '@topos/plugin-team')
    .map((row) => row.extensionData as MemberView);
}

function paint(): void {
  render(<TranscriptPane transcript={transcript()} session={IDLE} />);
}

describe('成员与子代理在转录里分开', () => {
  it('取成员的那支不把子代理算进来，工作项标识也认得回来', () => {
    expect(membersOf(memberRows()).map((one) => one.member)).toEqual(['阿岚', '小满']);
    expect(membersOf(memberRows()).map((one) => one.workItemId)).toEqual([
      WORK_ITEM_ID,
      'wi-77ab04',
    ]);
  });

  it('成员进黑板卡的名册，子代理仍是自己那张过程卡，谁也不在对方那一段里', () => {
    paint();

    expect(document.querySelectorAll('[data-member-roster] [data-member-name]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-row="subagent"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-team-board] [data-row="subagent"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-row="member"]')).toHaveLength(0);
  });

  it('同专家的两个成员是两张卡，且看得出不是同一位', () => {
    paint();

    const texts = [...document.querySelectorAll('[data-member-roster] [data-roster-name]')].map(
      (node) => node.textContent ?? '',
    );

    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toBe(texts[1]);
    expect(texts[0]?.includes('阿岚')).toBe(true);
    expect(texts[1]?.includes('小满')).toBe(true);
  });

  it('成员名之外还说得出它用的是哪位专家的本事', () => {
    paint();

    const row = document.querySelector('[data-member-name="阿岚"]');

    expect(row?.getAttribute('data-member-expert')).toBe('researcher');
    expect((row?.textContent ?? '').includes(expertIdentityOf('researcher').label)).toBe(true);
  });

  it('屏幕上没有裸标识，也没有英文状态枚举', () => {
    paint();

    const text = document.querySelector('[data-member-roster]')?.textContent ?? '';

    expect(text.includes(WORK_ITEM_ID)).toBe(false);
    expect(text.includes('running')).toBe(false);
    expect(text.includes(processState('running'))).toBe(true);
  });
});

describe('留言的落款认的是名册，不是专家表', () => {
  /**
   * **名册里没有的那个人（团长自己写的那条）不许去专家表里认亲。**
   *
   * `by` 是成员名，与内置专家 id 重名只是重名——顺着认下去，屏幕上会把一句
   * 「lead 说的」写成一位并不在这个团里的专家的称呼，而那是一句假话。
   */
  it('名册里查不到的落款按名字定色、名字原样显示', () => {
    const outsider = signerIdentityOf('writer', membersOf(memberRows()));

    expect(outsider.label).toBe('writer');
    expect(outsider.label).not.toBe(expertIdentityOf('writer').label);
    expect(outsider.tone).toBe(toneOfName('writer'));
  });

  it('名册里查得到就跟着那一位走——落款与名册同一个身份', () => {
    const members = membersOf(memberRows());

    expect(signerIdentityOf('阿岚', members)).toEqual(memberIdentityOf('阿岚', 'researcher'));
  });
});
