import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ScrollToLatest } from '@/features/conversation/ui/transcript/ScrollToLatest.js';
import { latestReplyKeyOf } from '@/features/conversation/ui/transcript/unread-replies.js';

/*
 * 守的不变量（U05）：离开底部期间按轮累计未读——同一轮持续输出只算 1 条，新的一轮再加
 * 1 条；跟随中长出来的内容不算未读；回到底部清零。点击回到底部：默认平滑滚动，减少动态
 * 效果时直接定位。
 */
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.motion;
});

function setup() {
  let height = 1000;
  let top = 400;
  const pane = document.createElement('div');
  pane.append(document.createElement('div'));
  Object.defineProperties(pane, {
    clientHeight: { get: () => 600 },
    scrollHeight: { get: () => height },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(value, height - 600));
      },
    },
  });
  const scrollTo = vi.fn((options: ScrollToOptions) => {
    pane.scrollTop = options.top ?? top;
  });
  pane.scrollTo = scrollTo as unknown as HTMLElement['scrollTo'];
  document.body.append(pane);
  let revision = 0;
  const view = render(<ScrollToLatest pane={pane} stickKey={revision} replyKey="round-0" />);
  const stream = (replyKey: string | undefined, nextHeight = height + 200) => {
    revision += 1;
    height = nextHeight;
    view.rerender(<ScrollToLatest pane={pane} stickKey={revision} replyKey={replyKey} />);
  };
  const leaveBottom = () =>
    act(() => {
      fireEvent.wheel(pane, { deltaY: -10 });
      top -= 10;
      fireEvent.scroll(pane);
    });
  const button = () => document.querySelector<HTMLElement>('[data-scroll-latest]');
  return { pane, stream, leaveBottom, button, scrollTo, top: () => top, height: () => height };
}

it('离底期间同一轮持续输出只算 1 条，新的一轮再加 1 条', () => {
  const fixture = setup();
  fixture.leaveBottom();
  expect(fixture.button()).not.toBeNull();
  expect(fixture.button()?.dataset.unread).toBeUndefined();
  fixture.stream('round-0');
  fixture.stream('round-0');
  fixture.stream('round-0');
  expect(fixture.button()?.dataset.unread).toBe('1');
  fixture.stream('round-1');
  fixture.stream('round-1');
  expect(fixture.button()?.dataset.unread).toBe('2');
  // 条数变化走礼貌播报。
  expect(fixture.button()?.getAttribute('aria-live')).toBe('polite');
});

it('跟随中长出来的内容不算未读；末行是用户消息时不计', () => {
  const fixture = setup();
  fixture.stream('round-0');
  fixture.stream('round-0');
  fixture.leaveBottom();
  expect(fixture.button()?.dataset.unread).toBeUndefined();
  fixture.stream(undefined);
  expect(fixture.button()?.dataset.unread).toBeUndefined();
});

it('点击回到底部并清零；再次离底时从零计起', () => {
  const fixture = setup();
  fixture.leaveBottom();
  fixture.stream('round-0');
  fixture.stream('round-1');
  expect(fixture.button()?.dataset.unread).toBe('2');
  act(() => {
    fixture.button()?.click();
  });
  expect(fixture.top()).toBe(fixture.height() - 600);
  expect(fixture.button()).toBeNull();
  fixture.leaveBottom();
  expect(fixture.button()?.dataset.unread).toBeUndefined();
  fixture.stream('round-1');
  expect(fixture.button()?.dataset.unread).toBe('1');
});

it('点击默认平滑滚动，减少动态效果时直接定位', () => {
  const smooth = setup();
  smooth.leaveBottom();
  act(() => {
    smooth.button()?.click();
  });
  expect(smooth.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
  cleanup();
  smooth.pane.remove();

  document.documentElement.dataset.motion = 'reduce';
  const reduced = setup();
  reduced.leaveBottom();
  act(() => {
    reduced.button()?.click();
  });
  expect(reduced.scrollTo).not.toHaveBeenCalled();
  expect(reduced.top()).toBe(reduced.height() - 600);
});

function row(id: string, role?: 'user' | 'assistant'): GuiRow {
  return { id, kind: 'text', seq: 0, frozen: true, ...(role === undefined ? {} : { role }) };
}

it('一轮回复的标识取最后一条用户消息之后的第一行，持续输出不变', () => {
  const rows = [row('u1', 'user'), row('tool-a'), row('a1', 'assistant')];
  expect(latestReplyKeyOf(rows)).toBe('tool-a');
  expect(latestReplyKeyOf([...rows, row('a2', 'assistant')])).toBe('tool-a');
  expect(latestReplyKeyOf([...rows, row('u2', 'user')])).toBeUndefined();
  expect(latestReplyKeyOf([...rows, row('u2', 'user'), row('b1', 'assistant')])).toBe('b1');
});
