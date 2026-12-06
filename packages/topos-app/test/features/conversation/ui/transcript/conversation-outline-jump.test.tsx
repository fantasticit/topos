import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

/*
 * 守的不变量（U03）：对话目录从转录的真实入口接到虚拟器。点目录里一轮，虚拟化未挂载的
 * 那一轮也被挂出来，焦点落到该轮的用户消息上。
 */
afterEach(cleanup);

function rowsOf(count: number): TranscriptState['rows'] {
  return Array.from({ length: count }, (_, index) => [
    {
      id: `user-${String(index)}`,
      kind: 'text' as const,
      role: 'user' as const,
      text: `问题 ${String(index)}`,
      seq: index * 2 + 1,
      frozen: true,
    },
    {
      id: `answer-${String(index)}`,
      kind: 'text' as const,
      role: 'assistant' as const,
      text: `回答 ${String(index)}`,
      seq: index * 2 + 2,
      frozen: true,
    },
  ]).flat();
}

it('点目录项跳到未挂载的轮次，焦点移到该轮用户消息', () => {
  const rows = rowsOf(80);
  let top = 0;
  const total = 80 * 400;
  const attach = (node: HTMLDivElement | null) => {
    if (node === null) {
      return;
    }
    Object.defineProperties(node, {
      clientHeight: { configurable: true, get: () => 600 },
      scrollHeight: { configurable: true, get: () => total },
      scrollTop: {
        configurable: true,
        get: () => top,
        set: (value: number) => {
          top = Math.max(0, Math.min(value, total - 600));
        },
      },
    });
    const canvas = node.querySelector<HTMLElement>('[data-transcript-virtual-canvas]');
    if (canvas !== null) {
      canvas.getBoundingClientRect = () => ({ top: -top }) as DOMRect;
    }
  };
  const view = render(
    <TranscriptPane
      transcript={{ rows, lastSeq: rows.length, seen: new Set<string>() }}
      session={{ sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] }}
      scrollPaneRef={attach}
    />,
  );
  const target = () => view.container.querySelector<HTMLElement>('[data-outline-target="user-40"]');
  expect(target()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '对话目录' }));
  const item = document.querySelector<HTMLElement>('[data-outline-item="user-40"]');
  expect(item).not.toBeNull();
  act(() => {
    fireEvent.click(item!);
  });
  expect(target()).not.toBeNull();
  expect(document.activeElement).toBe(target());
});
