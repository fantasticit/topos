/**
 * 对话页「跳到最新」：离开底部才出现，点一下贴回最底。
 *
 * 它必须浮在输入卡上方、**不能进滚动内容**——塞进转录尾部等于滚到底才看得到，
 * 跟「离开底部才需要它」正好反了。贴底时不出现。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';

afterEach(cleanup);

describe('跳到最新', () => {
  it('主对话的真实滚动容器保留可见滚动条标记', () => {
    renderTranscript();
    const pane = document.querySelector('[data-scroll-pane]');
    expect(pane?.getAttribute('data-primary-scroll-region')).toBe('true');
    expect(document.querySelectorAll('[data-primary-scroll-region]')).toHaveLength(1);
  });

  it('贴底时不展示跳转按钮', () => {
    renderTranscript();
    expect(document.querySelector('[data-scroll-latest]')).toBeNull();
  });

  it('向上滚离开底部时出现在输入卡上方，且不进滚动层', () => {
    renderTranscript();
    const pane = document.querySelector('[data-scroll-pane]');
    if (!(pane instanceof HTMLElement)) {
      throw new Error('missing pane');
    }
    leaveBottom(pane);
    fireEvent.scroll(pane);

    const jump = document.querySelector('[data-scroll-latest]');
    const dock = document.querySelector('[data-composer-dock="bottom"]');
    if (jump === null || dock === null) {
      throw new Error('jump or dock missing');
    }
    expect(pane.contains(jump)).toBe(false);
    expect(jump.compareDocumentPosition(dock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('点击跳转贴回底部并隐藏', async () => {
    const user = userEvent.setup();
    renderTranscript();
    const pane = document.querySelector('[data-scroll-pane]');
    if (!(pane instanceof HTMLElement)) {
      throw new Error('missing pane');
    }
    leaveBottom(pane);
    fireEvent.scroll(pane);
    await user.click(document.querySelector('[data-scroll-latest]')!);
    expect(pane.scrollTop).toBe(pane.scrollHeight - pane.clientHeight);
    expect(document.querySelector('[data-scroll-latest]')).toBeNull();
  });

  it('贴底时收到新消息滚到最底', () => {
    const first = transcriptOf(2);
    const { rerender } = render(
      <App
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 'a',
          sessions: [{ sessionId: 'a', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
        }}
        transcript={first}
      />,
    );
    const pane = document.querySelector('[data-scroll-pane]');
    if (!(pane instanceof HTMLElement)) {
      throw new Error('missing pane');
    }
    Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(pane, 'scrollHeight', {
      configurable: true,
      writable: true,
      value: 2000,
    });
    Object.defineProperty(pane, 'scrollTop', { configurable: true, writable: true, value: 1600 });
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 2500 });
    rerender(
      <App
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 'a',
          sessions: [{ sessionId: 'a', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
        }}
        transcript={transcriptOf(3)}
      />,
    );
    expect(pane.scrollTop).toBe(2100);
  });
});

function renderTranscript(): void {
  render(
    <App
      initial={{
        ...initialState(),
        route: 'transcript',
        currentSessionId: 'a',
        sessions: [{ sessionId: 'a', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
      }}
      transcript={transcriptOf(2)}
    />,
  );
}

function transcriptOf(lastSeq: number): TranscriptState {
  // **可变数组**： 是 readonly 的，往上 push 是类型错误。
  // vitest 不做类型检查，所以它只在 `tsc` 那一步才显形。
  const rows: TranscriptState['rows'][number][] = [
    { id: 'u', kind: 'text', frozen: true, seq: 1, role: 'user', text: 'hi', preview: 'hi' },
    { id: 'a', kind: 'text', frozen: true, seq: 2, text: 'yo' },
  ];
  if (lastSeq >= 3) {
    rows.push({ id: 'a2', kind: 'text', frozen: true, seq: 3, text: 'next' });
  }
  return { lastSeq, seen: new Set(rows.map((row) => String(row.seq))), rows };
}

function leaveBottom(pane: HTMLElement): void {
  Object.defineProperty(pane, 'clientHeight', { configurable: true, value: 400 });
  Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 2000 });
  Object.defineProperty(pane, 'scrollTop', { configurable: true, writable: true, value: 0 });
}
