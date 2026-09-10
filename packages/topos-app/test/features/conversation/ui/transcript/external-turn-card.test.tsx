/**
 * **外部 Agent 那一轮要看得出不是主 Agent 干的。**
 *
 * 两者此前走的是**同一个** `<article data-role="assistant">`：只把头像里那枚品牌标志换成
 * 一个通用的 `>_`、名字换成执行者名。实测的现象是"读下来像同一个人说了两段话"——看不出
 * 第二段是另一个进程在本机跑出来的，也看不出它在哪个目录里干的。
 *
 * 这条用例守的是**结构上的区别**：外部那一轮收进一张有自己边界的卡，头部带得出它是哪一家
 * 与在哪儿干的；而主 Agent 那一轮一个字节都没变。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function externalTranscript(): TranscriptState {
  return [
    event(1, { type: 'assistant.message', text: '我来安排。' }),
    event(2, {
      type: '$unknown',
      unknownType: 'topos.external-agent.message',
      payload: {
        messageId: 'm1',
        agent: 'Claude Code',
        text: '你好！有什么可以帮你的吗？',
        done: true,
        status: 'completed',
      },
    }),
  ].reduce(applyFrame, emptyTranscript());
}

const execution = () => ({ provider: 'claude' as const, project: '/Users/z/Documents/custw' });

describe('外部 Agent 的执行卡', () => {
  it('外部那一轮有自己的卡边界，主 Agent 那一轮没有', () => {
    const { container } = render(
      <TranscriptPane
        transcript={externalTranscript()}
        session={IDLE}
        externalExecution={execution}
      />,
    );

    const cards = container.querySelectorAll('[data-external-turn]');
    expect(cards).toHaveLength(1);
    expect(cards[0]?.getAttribute('data-external-turn')).toBe('Claude Code');
  });

  it('头部说得出它是哪一家、在哪个目录里干的', () => {
    const { container } = render(
      <TranscriptPane
        transcript={externalTranscript()}
        session={IDLE}
        externalExecution={execution}
      />,
    );
    const card = container.querySelector('[data-external-turn]');

    expect(card?.querySelector('[data-provider-icon="claude"]')).not.toBeNull();
    expect(card?.querySelector('[data-external-where]')?.textContent).toContain('custw');
  });

  /*
   * **拿不到执行信息时不编一个**：非 Git 目录、历史回放、宿主还没答上来，都可能没有
   * 这一份。那时卡照样成立（它的边界与身份来自转录本身），只是不摆目录。
   */
  it('拿不到执行信息时卡还在，只是不摆目录', () => {
    const { container } = render(
      <TranscriptPane transcript={externalTranscript()} session={IDLE} />,
    );

    expect(container.querySelector('[data-external-turn]')).not.toBeNull();
    expect(container.querySelector('[data-external-where]')).toBeNull();
  });
});
