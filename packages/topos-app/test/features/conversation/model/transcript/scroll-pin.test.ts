import { afterEach, describe, expect, it } from 'vitest';

import { isPinnedToBottom } from '@/features/conversation/model/transcript/scroll-pin.js';
import {
  followPinned,
  pinToBottom,
  watchPinned,
} from '@/features/conversation/ui/transcript/scroll-pin.js';

describe('贴底判定', () => {
  it('距底部不超过 slack 就算贴底，再往上就不是', () => {
    const box = { scrollTop: 1568, clientHeight: 400, scrollHeight: 2000 };
    expect(isPinnedToBottom(box, 32)).toBe(true);
    expect(isPinnedToBottom({ ...box, scrollTop: 1500 }, 32)).toBe(false);
  });
});

describe('watchPinned', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('滚动离开底部时改口，不再报贴底', () => {
    const pane = overflowPane({ clientHeight: 400, scrollHeight: 2000, scrollTop: 1600 });
    const seen: boolean[] = [];
    const stop = watchPinned(pane, (pinned) => {
      seen.push(pinned);
    });
    expect(seen.at(-1)).toBe(true);
    Object.defineProperty(pane, 'scrollTop', { configurable: true, writable: true, value: 0 });
    pane.dispatchEvent(new Event('scroll'));
    expect(seen.at(-1)).toBe(false);
    stop();
  });
});

describe('pinToBottom', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('把 scrollTop 推到能到的最底', () => {
    const pane = overflowPane({ clientHeight: 400, scrollHeight: 2000, scrollTop: 0 });
    pinToBottom(pane);
    expect(pane.scrollTop).toBe(1600);
  });
});

describe('followPinned', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('贴底时内容变高要跟着滚到底', () => {
    const pane = overflowPane({ clientHeight: 400, scrollHeight: 2000, scrollTop: 1600 });
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 2500 });
    expect(followPinned(pane, true)).toBe(true);
    expect(pane.scrollTop).toBe(2100);
  });

  it('离开底部时内容变高不抢滚动位置', () => {
    const pane = overflowPane({ clientHeight: 400, scrollHeight: 2000, scrollTop: 80 });
    Object.defineProperty(pane, 'scrollHeight', { configurable: true, value: 2500 });
    expect(followPinned(pane, false)).toBe(false);
    expect(pane.scrollTop).toBe(80);
  });
});

function overflowPane(box: {
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly scrollTop: number;
}): HTMLDivElement {
  const pane = document.createElement('div');
  Object.defineProperty(pane, 'clientHeight', {
    configurable: true,
    value: box.clientHeight,
  });
  Object.defineProperty(pane, 'scrollHeight', {
    configurable: true,
    value: box.scrollHeight,
  });
  Object.defineProperty(pane, 'scrollTop', {
    configurable: true,
    writable: true,
    value: box.scrollTop,
  });
  document.body.appendChild(pane);
  return pane;
}
