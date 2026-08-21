/**
 * **转录里的成员也得看得出是成员。**
 *
 * 投影把 `member.*` 落成了自己的一类行，但界面若不认这一类，它在转录里就是一片空白
 * （`AssistantBodyRow` 兜底返回 `null`）——成员跑起来了，用户仍然只看到一条工作项
 * 自己变了颜色。
 *
 * 成员现在归进那一次派活的**团队黑板卡**（`TeamBoard.tsx`）：一轮派出去的几个人
 * 是一次派活，一人一张孤卡摆在转录里只是把这队人拆碎。这条用例守的是**它没被拆碎、
 * 也没跟子代理混成一类**，以及三件老规矩——名字是成员名、专家摆在旁边、
 * 不透明的工作项标识一个字符都不上屏。
 *
 * 帧流里**两种执行体都有**：只有成员时，"成员那张卡不是子代理那张"在"压根没有
 * 子代理"的情况下也成立，是一条假绿。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { expertIdentityOf } from '@/agent-identity.js';
import { TranscriptPane } from '@/AppTranscript.js';
import { processState } from '@/process-names.js';
import { applyFrame, emptyTranscript, type TranscriptState } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

/** 不透明的工作项标识：一个字符都不该上屏。 */
const WORK_ITEM_ID = 'wi-1391874d-6d2c';

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function transcript(): TranscriptState {
  return [
    event(1, { type: 'subagent.started', id: 'sa1', expert: 'writer', task: '写结论' }),
    event(2, {
      type: 'member.started',
      member: '阿岚',
      workItemId: WORK_ITEM_ID,
      expert: 'researcher',
      task: '把协议闸门核一遍',
    }),
  ].reduce(applyFrame, emptyTranscript());
}

describe('转录里的成员', () => {
  it('成员归黑板卡的名册，子代理仍是过程卡——两者认得出不是同一类', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);

    expect(container.querySelector('[data-team-board] [data-member-name="阿岚"]')).not.toBeNull();
    expect(container.querySelector('[data-row="subagent"]')).not.toBeNull();
    // 子代理不许被顺手卷进黑板卡：它不在名单上、也不往黑板写一个字。
    expect(container.querySelector('[data-team-board] [data-row="subagent"]')).toBeNull();
  });

  it('名字是成员名，专家摆在旁边——两个字段都说得出来', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);
    const card = container.querySelector('[data-member-name="阿岚"]');

    expect(card?.querySelector('[data-roster-name]')?.textContent).toBe('阿岚');
    expect(card?.getAttribute('data-member-expert')).toBe('researcher');
    expect((card?.textContent ?? '').includes(expertIdentityOf('researcher').label)).toBe(true);
  });

  it('卡片上没有裸的工作项标识，状态也翻译过', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);
    const text = container.querySelector('[data-member-name="阿岚"]')?.textContent ?? '';

    expect(text.includes(WORK_ITEM_ID)).toBe(false);
    expect(text.includes('running')).toBe(false);
    expect(text.includes(processState('running'))).toBe(true);
  });
});
