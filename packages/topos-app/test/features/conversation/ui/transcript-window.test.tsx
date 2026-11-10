import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function delta(seq: number, text: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'message.delta', channel: 'answer', text },
  } as unknown as ServerFrame;
}

/** 一段有 120 条独立助手消息的长对话。 */
function longTranscript() {
  let state = emptyTranscript();
  for (let i = 1; i <= 120; i += 1) {
    /*
     * 每条都定稿，才会各占一行，而不是拼进同一个气泡。
     *
     * **事件类型必须是真的那个 `message.end`**。这里曾经写的是 `message.completed`
     * ——协议里没有这个类型，于是它落进投影的兜底分支、插了一行没有正文的行，
     * 而这 120 句是靠**那行垃圾**隔开的（旧的归组判据认"最后一行"）。也就是说
     * 这条用例当时依赖的正是后来被修掉的那个 bug；归组改成按通道找之后它当场红，
     * 而红得对：真发 `message.end` 才是"定稿"。
     */
    state = applyFrame(state, delta(i * 2 - 1, `第 ${String(i)} 句`));
    state = applyFrame(state, {
      v: 2,
      runId: 'r1',
      seq: i * 2,
      ts: i * 2,
      kind: 'event',
      event: { type: 'message.end', channel: 'answer' },
    } as unknown as ServerFrame);
  }
  return state;
}

function longConversation() {
  return {
    ...emptyTranscript(),
    rows: Array.from({ length: 260 }, (_, index) => [
      {
        id: `user-${String(index)}`,
        kind: 'text' as const,
        role: 'user' as const,
        text: `第 ${String(index + 1)} 个问题`,
        seq: index * 2 + 1,
        frozen: true,
      },
      {
        id: `answer-${String(index)}`,
        kind: 'text' as const,
        role: 'assistant' as const,
        text: `第 ${String(index + 1)} 个回答`,
        seq: index * 2 + 2,
        frozen: true,
      },
    ]).flat(),
  };
}

describe('转录面板真渲染的时候', () => {
  it('长对话里显示的是最后那一句，不是第一句', () => {
    render(
      <TranscriptPane
        transcript={longTranscript()}
        session={{
          sessionId: 's1',
          workspaceId: 'w',
          phase: 'idle',
          pendingRequests: [],
        }}
      />,
    );

    const text = document.querySelector('[data-view="transcript"]')?.textContent ?? '';
    expect(text.includes('第 120 句')).toBe(true);
  });

  it('只挂载视口附近的轮次，不为整份长对话创建内容 DOM', () => {
    render(
      <TranscriptPane
        transcript={longConversation()}
        session={{
          sessionId: 's1',
          workspaceId: 'w',
          phase: 'idle',
          pendingRequests: [],
        }}
      />,
    );

    const transcript = document.querySelector('[data-view="transcript"]');
    const turns = transcript?.querySelectorAll('article[data-role]') ?? [];
    const anchors = transcript?.querySelectorAll('[data-outline-anchor]') ?? [];
    expect(turns.length).toBeLessThan(80);
    expect(anchors).toHaveLength(520);
    expect(transcript?.textContent).toContain('第 260 个回答');
    expect(transcript?.textContent).not.toContain('第 1 个问题');

    fireEvent.click(screen.getByRole('button', { name: /用户消息：第 1 个问题/ }));
    expect(transcript?.textContent).toContain('第 1 个问题');
    expect(transcript?.querySelectorAll('article[data-role]').length).toBeLessThan(80);
  });
});
