import { afterEach, expect, it } from 'vitest';
import { setFollowing } from '@/features/conversation/ui/transcript/scroll-follow.js';
import { watchPinned } from '@/features/conversation/ui/transcript/scroll-pin.js';

const OriginalObserver = globalThis.ResizeObserver;
afterEach(() => {
  globalThis.ResizeObserver = OriginalObserver;
});

it('主动回到底部后，尚未派发 scroll 事件的尺寸变化也使用当前跟随状态', () => {
  let resize!: ResizeObserverCallback;
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      resize = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const pane = document.createElement('div');
  pane.append(document.createElement('div'));
  let top = 100;
  Object.defineProperties(pane, {
    clientHeight: { value: 600 },
    scrollHeight: { value: 1400 },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    },
  });
  const seen: boolean[] = [];
  setFollowing(pane, false);
  const stop = watchPinned(pane, (value) => seen.push(value));
  // 用户主动回到最新，尺寸变化早于浏览器派发 scroll 事件。
  setFollowing(pane, true);
  resize([], {} as ResizeObserver);
  expect(top).toBe(800);
  setFollowing(pane, false);
  top = 100;
  resize([], {} as ResizeObserver);
  expect(top).toBe(100);
  expect(seen).toEqual([false, true, false]);
  stop();
});
