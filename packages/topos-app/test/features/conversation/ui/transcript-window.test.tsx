/**
 * **长对话要看得见新内容，而不是永远停在最早那五十行。**
 *
 * `AppTranscript` 里写的是 `visibleRows(rows, 0, 50)`，而 `visibleRows` 就是
 * `rows.slice(start, start + windowSize)`——`start` 恒为 0。于是：
 *
 *  - 窗口方向反了。要留的是**尾部**，因为新内容长在尾部；
 *  - 截断发生在 `surfaceRows` **之前**，被滤掉的行照样占额度；
 *  - 一次带十来个工具调用的 turn 就能超过 50 行，重连回放整份日志更是必然。
 *
 * 用户看到的是：模型还在说，画面一个字都不动，而滚动条还在往下走。
 *
 * 判据落在**最后一行到底是不是最后一行**上——渲染了多少行不是用户关心的事。
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
  surfaceRows,
  windowRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function delta(seq: number, text: string): ServerFrame {
  return {
    v: 1,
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
      v: 1,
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
    rows: Array.from({ length: 120 }, (_, index) => [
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

describe('对话长过窗口之后', () => {
  it('留下的是最后那一批，不是最早那一批', () => {
    const rows = windowRows(surfaceRows(longTranscript().rows), 50);

    expect(rows.at(-1)?.text).toContain('第 120 句');
  });

  it('最早那句已经滚出窗口——否则说明压根没有窗口', () => {
    const rows = windowRows(surfaceRows(longTranscript().rows), 50);

    expect(rows.some((row) => (row.text ?? '').includes('第 1 句'))).toBe(false);
  });

  it('窗口装得下时一行都不丢', () => {
    const rows = windowRows(surfaceRows(longTranscript().rows), 500);

    expect(rows.at(0)?.text).toContain('第 1 句');
    expect(rows.at(-1)?.text).toContain('第 120 句');
  });

  it('截断发生在过滤之后：看不见的行不占额度', () => {
    let state = emptyTranscript();
    // 先塞一批**不会显示**的行，再塞两条会显示的。
    for (let i = 1; i <= 60; i += 1) {
      state = applyFrame(state, {
        v: 1,
        runId: 'r1',
        seq: i,
        ts: i,
        kind: 'event',
        event: { type: 'message.delta', channel: 'reasoning', text: '' },
      } as unknown as ServerFrame);
    }
    state = applyFrame(state, delta(200, '看得见的一句'));

    const rows = windowRows(surfaceRows(state.rows), 5);

    expect(rows.some((row) => (row.text ?? '').includes('看得见的一句'))).toBe(true);
  });
});

/**
 * **接线也要验。**
 *
 * 上面几条测的是 `windowRows` 这个纯函数——变异检验当场证明它们盖不住接线：
 * 把组件里改回 `slice(0, N)`（即缺陷原样），四条照绿。判据因此要落在
 * **真渲染出来的东西**上。
 */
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
    expect(anchors).toHaveLength(240);
    expect(transcript?.textContent).toContain('第 120 个回答');
    expect(transcript?.textContent).not.toContain('第 1 个问题');

    fireEvent.click(screen.getByRole('button', { name: /用户消息：第 1 个问题/ }));
    expect(transcript?.textContent).toContain('第 1 个问题');
    expect(transcript?.querySelectorAll('article[data-role]').length).toBeLessThan(80);
  });
});
