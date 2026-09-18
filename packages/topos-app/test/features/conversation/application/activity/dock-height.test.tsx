/**
 * **贴底的输入坞盖住了内容底部。**
 *
 * 开玻璃时输入坞是 `position: absolute; bottom: 0`，浮在转录之上；滚动区靠一条
 * `padding-bottom` 给它让位。那条留白此前是**写死的 168px**，而实测坞高 **222px**
 * （1440×900、气泡主题、无附件无报错的最小形态）——于是底部 54px 永久压在坞下面，
 * 正好吞掉每条消息末尾那条 34px 的操作栏（复制等按钮点不到）。
 *
 * **把常数改大治不住**：坞高是变量，附件、报错条、多行输入、底部那排标签换行都会把它
 * 顶高。任何一个常数都只是把故障挪到下一次布局变化。所以改成坞自己量、自己发布，
 * 滚动区按实测值让位。
 *
 * 两条断言各挡一半，缺任一条这个 bug 都能原样复发：
 *
 *  1. **发布**：坞把自己的高度写到 `[data-main]` 上的自定义属性里，撤场时清掉。
 *  2. **消费**：样式表真的用那个变量算留白。只有第 1 条的话，就是本仓反复出过的
 *     "有实现、有用例、零调用者"——变量发布得好好的，而 CSS 里仍然是那个常数。
 */
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DOCK_HEIGHT_VAR,
  useDockHeight,
} from '@/features/conversation/application/activity/use-dock-height.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../src');

const REAL_OBSERVER = globalThis.ResizeObserver;

afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = REAL_OBSERVER;
});

/**
 * 可手动触发的 ResizeObserver：jsdom 没有布局，尺寸变化只能由用例自己喂。
 *
 * **直接赋值而不是 `vi.stubGlobal`**：`test/setup.ts` 里那份用 `defineProperty` 装的桩
 * 只给了 `writable`，没给 `configurable`，再 `defineProperty` 一次会抛
 * `Cannot redefine property`。可写属性照常赋值即可。
 */
function stubResizeObserver(): { fire: () => void } {
  const callbacks: (() => void)[] = [];
  class Recording {
    constructor(callback: () => void) {
      callbacks.push(callback);
    }
    observe(): void {
      return undefined;
    }
    unobserve(): void {
      return undefined;
    }
    disconnect(): void {
      return undefined;
    }
  }
  globalThis.ResizeObserver = Recording as unknown as typeof ResizeObserver;
  return {
    fire: () => {
      for (const callback of callbacks) {
        callback();
      }
    },
  };
}

function Harness(props: { readonly active: boolean; readonly height: number }) {
  const setDock = useDockHeight(props.active);
  return (
    <main data-main="transcript" data-testid="main">
      <div
        data-testid="dock"
        ref={(node) => {
          if (node !== null) {
            // jsdom 的盒模型恒为 0，高度只能由用例喂进去。
            node.getBoundingClientRect = () => ({ height: props.height }) as DOMRect;
          }
          setDock(node);
        }}
      />
    </main>
  );
}

function varOf(element: HTMLElement): string {
  return element.style.getPropertyValue(DOCK_HEIGHT_VAR);
}

describe('输入坞把自己的高度发布出去', () => {
  it('挂载后写在 [data-main] 上，值就是量出来的高度', () => {
    stubResizeObserver();
    const view = render(<Harness active height={222} />);

    expect(varOf(view.getByTestId('main'))).toBe('222px');
  });

  it('尺寸变了跟着变——常数追不上的正是这一步', () => {
    const observer = stubResizeObserver();
    const view = render(<Harness active height={222} />);
    const main = view.getByTestId('main');

    view.getByTestId('dock').getBoundingClientRect = () => ({ height: 310 }) as DOMRect;
    observer.fire();

    expect(varOf(main)).toBe('310px');
  });

  it('撤场时清掉，不留一个过期的留白', () => {
    stubResizeObserver();
    const view = render(<Harness active height={222} />);
    const main = view.getByTestId('main');
    expect(varOf(main)).toBe('222px');

    view.rerender(<Harness active={false} height={222} />);

    expect(varOf(main)).toBe('');
  });

  /** 小数高度会让留白差一个像素，内容底部露出一条缝——向上取整。 */
  it('高度向上取整', () => {
    stubResizeObserver();
    const view = render(<Harness active height={221.4} />);

    expect(varOf(view.getByTestId('main'))).toBe('222px');
  });
});

describe('滚动区真的按这个变量让位', () => {
  it('玻璃那条留白引用 --dock-height，而不是一个写死的高度', () => {
    const css = readFileSync(path.join(srcDir, 'shared/ui/layout.module.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    const rule = css.slice(css.indexOf("[data-main='transcript'] .body"));
    const body = rule.slice(rule.indexOf('{') + 1, rule.indexOf('}'));

    expect(body).toContain(`var(${DOCK_HEIGHT_VAR}`);
    // 兜底值可以有（观察器还没跑第一轮的那一帧），但不许是唯一的答案。
    expect(/padding-bottom:\s*\d+px\s*;/.test(body)).toBe(false);
  });
});

/**
 * **浮在转录上的那两块面板也要给坞让位。**
 *
 * 活动面板（通用那一份与团队那一份）是绝对定位在 `.stage` 上的一层，而 `.stage` 的
 * 下沿就是窗口下沿——输入坞是**浮在它上面**的另一层绝对定位。两份面板原先都按
 * `max-height: calc(100% - 32px)` 封顶，于是它们一路长到坞底下去：屏幕上是坞压着面板的
 * 下半截，面板还从坞下面再露出两行。用户报的就是这个（「团队卡片超出 chat 了」）。
 *
 * 实测（1280×720，团队面板、七位成员）：修复前面板下沿 704、坞上沿 544，压进去 160px；
 * 修复后面板下沿 532，与坞之间留 12px。
 *
 * 坞高是变的（附件、报错条、多行输入都会顶高它），所以这一条钉的是**"必须引用那格
 * 变量"**，而不是某个具体数字——与上面滚动区那一条同一个判据。
 */
describe('浮在转录上的面板也按这个变量让位', () => {
  const panels = [
    'features/conversation/ui/activity/active-dock.module.css',
    'features/conversation/ui/activity/team-activity.module.css',
  ];

  for (const file of panels) {
    it(`${file} 的面板高度上限引用 --dock-height`, () => {
      const css = readFileSync(path.join(srcDir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const rules = [...css.matchAll(/max-height:([^;]*);/g)].map((one) => one[1] ?? '');

      expect(rules.some((one) => one.includes(`var(${DOCK_HEIGHT_VAR}`))).toBe(true);
      // 只减一个常数的那一版必须消失，否则它会安静地把面板压进坞底下。
      expect(rules.some((one) => /^\s*calc\(100% - \d+px\)\s*$/.test(one))).toBe(false);
    });
  }
});
