import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ScrollToLatest } from '@/features/conversation/ui/transcript/ScrollToLatest.js';

afterEach(cleanup);

/** 人往上翻了一段：改 `scrollTop` 之后要**自己派发一次 scroll**，jsdom 不会替你发。 */
function scrollUp(pane: HTMLElement): void {
  pane.scrollTop = 0;
  pane.dispatchEvent(new Event('scroll'));
}

/**
 * jsdom 不排版，滚动尺寸得自己给：一屏 300、内容 1000，贴底就是 scrollTop 700。
 *
 * **`scrollHeight` 是 getter 而不是常量**：写死之后"跳到底部之后内容继续长"这一档
 * 整个测不到，而那正是「跳完还跟不跟」这条要守的东西。
 */
function scrollablePane(): { readonly pane: HTMLElement; grow: (height: number) => void } {
  const pane = document.createElement('div');
  let height = 1000;
  Object.defineProperty(pane, 'scrollHeight', { get: () => height, configurable: true });
  Object.defineProperty(pane, 'clientHeight', { value: 300, configurable: true });
  pane.scrollTop = 0;
  document.body.append(pane);
  return {
    pane,
    grow: (next) => {
      height = next;
    },
  };
}

describe('回到最新', () => {
  it('人往上翻着，来了新内容也不打断他', () => {
    const { pane } = scrollablePane();
    const view = render(<ScrollToLatest pane={pane} stickKey={1} />);
    view.rerender(<ScrollToLatest pane={pane} stickKey={2} />);
    expect(pane.scrollTop).toBe(0);
  });

  it('自己刚说了一句话，就带他回到底部——不管此刻翻到了哪里', () => {
    const { pane } = scrollablePane();
    const view = render(<ScrollToLatest pane={pane} stickKey={1} jumpKey="u1" />);
    scrollUp(pane);
    view.rerender(<ScrollToLatest pane={pane} stickKey={2} jumpKey="u2" />);
    expect(pane.scrollTop).toBe(700);
  });

  it('同一句话重渲染多少次都不再抢滚动条', () => {
    const { pane } = scrollablePane();
    const view = render(<ScrollToLatest pane={pane} stickKey={1} jumpKey="u1" />);
    scrollUp(pane);
    view.rerender(<ScrollToLatest pane={pane} stickKey={2} jumpKey="u1" />);
    expect(pane.scrollTop).toBe(0);
  });
});

describe('跳完之后', () => {
  it('接着长出来的内容仍然跟着走——跳转把「贴底」这件事也重新认了', () => {
    const { pane, grow } = scrollablePane();
    const view = render(<ScrollToLatest pane={pane} stickKey={1} jumpKey="u1" />);
    scrollUp(pane);
    view.rerender(<ScrollToLatest pane={pane} stickKey={2} jumpKey="u2" />);
    expect(pane.scrollTop).toBe(700);

    // 模型接着输出：内容长到 1500，贴底就是 1200。
    grow(1500);
    view.rerender(<ScrollToLatest pane={pane} stickKey={3} jumpKey="u2" />);
    expect(pane.scrollTop).toBe(1200);
  });

  it('那颗「滚动到最新」跟着收起来——人已经在最新处了', () => {
    const { pane } = scrollablePane();
    const view = render(<ScrollToLatest pane={pane} stickKey={1} jumpKey="u1" />);
    scrollUp(pane);
    // 先把 setState 冲出来，按钮才查得到。
    view.rerender(<ScrollToLatest pane={pane} stickKey={1} jumpKey="u1" />);
    expect(document.querySelector('[data-scroll-latest]')).not.toBeNull();

    view.rerender(<ScrollToLatest pane={pane} stickKey={2} jumpKey="u2" />);
    expect(document.querySelector('[data-scroll-latest]')).toBeNull();
  });
});
