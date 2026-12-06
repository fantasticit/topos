import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/*
 * 守的不变量：流式正文成批到达时，转录按帧逐步放出，而不是整批一次画上；定稿后立即是
 * 全文。帧与时钟由用例驱动，不睡墙钟。
 */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setupClock() {
  let now = 0;
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  return {
    frame: (ms: number) =>
      act(() => {
        now += ms;
        frames.splice(0).forEach((callback) => callback(now));
      }),
  };
}

const SESSION = {
  sessionId: 's1',
  workspaceId: 'w1',
  phase: 'running' as const,
  pendingRequests: [],
};
const user = { id: 'u', kind: 'text', role: 'user', text: '问', seq: 1, frozen: true } as GuiRow;
function answer(text: string, frozen: boolean): GuiRow {
  return { id: 'a', kind: 'text', role: 'assistant', text, seq: 2, frozen };
}
function paneOf(row: GuiRow, phase: 'running' | 'idle' = 'running') {
  return (
    <TranscriptPane
      transcript={{ rows: [user, row], lastSeq: 2, seen: new Set() }}
      session={{ ...SESSION, phase }}
    />
  );
}
const shownText = (container: HTMLElement) =>
  container.querySelector('[data-row="text"][data-role="assistant"]')?.textContent ?? '';

it('成批到达的流式正文按帧逐步放出，定稿后立即是全文', () => {
  const clock = setupClock();
  const view = render(paneOf(answer('开头', false)));
  const batch = `开头${'后续内容'.repeat(100)}`;
  view.rerender(paneOf(answer(batch, false)));
  expect(shownText(view.container)).toBe('开头');
  clock.frame(40);
  const partial = shownText(view.container).length;
  expect(partial).toBeGreaterThan(2);
  expect(partial).toBeLessThan(batch.length);
  for (let index = 0; index < 100 && shownText(view.container).length < batch.length; index += 1) {
    clock.frame(40);
  }
  expect(shownText(view.container)).toBe(batch);
  const more = `${batch}再来一批`.padEnd(batch.length + 300, '字');
  view.rerender(paneOf(answer(more, false)));
  view.rerender(paneOf(answer(more, true), 'idle'));
  expect(shownText(view.container)).toBe(more);
});
