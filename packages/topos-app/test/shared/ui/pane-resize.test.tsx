/**
 * **那根分隔条自己的边角。**
 *
 * 「我的文件」与对话区共用这一份 hook，所以夹紧、键盘、缺省这几条钉在它自己这一层；
 * 两个调用点各自的用例只验"接上了没有"。
 */
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useState } from 'react';

import { usePaneResize, type PaneResizeOptions } from '@/shared/ui/use-pane-resize.js';

const REAL_RESIZE_OBSERVER = globalThis.ResizeObserver;
let notifyResize: (() => void) | undefined;

beforeEach(() => {
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      notifyResize = () => callback([], this as unknown as ResizeObserver);
    }
    observe(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = REAL_RESIZE_OBSERVER;
  notifyResize = undefined;
});

const BASE: PaneResizeOptions = {
  variable: '--pane-width',
  className: 'handle',
  label: '调整宽度',
  hook: 'data-probe',
  min: 300,
  max: 900,
  otherMin: 400,
};

function Fixture(props: { readonly options?: Partial<PaneResizeOptions> }) {
  const resize = usePaneResize({ ...BASE, ...props.options });
  return (
    <div ref={resize.contentRef} data-testid="content" style={resize.style}>
      {resize.handle}
      <div ref={resize.paneRef} data-testid="pane" />
    </div>
  );
}

const content = (): HTMLElement => screen.getByTestId('content');
const bar = (): HTMLElement => document.querySelector('[data-probe]') as HTMLElement;
const widthOf = (): string => content().style.getPropertyValue('--pane-width');

function measure(options: { readonly area: number; readonly pane: number }): void {
  Object.defineProperty(content(), 'clientWidth', { configurable: true, value: options.area });
  Object.defineProperty(screen.getByTestId('pane'), 'clientWidth', {
    configurable: true,
    value: options.pane,
  });
}

/** jsdom 没有 `PointerEvent`，`fireEvent.pointerDown` 造出来的事件不带 `clientX`。 */
function pointer(type: 'pointerDown' | 'pointerMove', x: number): void {
  const event = createEvent[type](bar());
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  fireEvent(bar(), event);
}

describe('可拖的分隔条', () => {
  it('给了缺省宽度就下发它，没给就一个字都不写', () => {
    const { unmount } = render(<Fixture options={{ initial: 384 }} />);
    expect(widthOf()).toBe('384px');
    unmount();

    render(<Fixture />);
    expect(widthOf()).toBe('');
  });

  it('没拖过时窗口变窄也不插手——缺省布局归样式表管', () => {
    render(<Fixture />);
    measure({ area: 500, pane: 0 });

    act(() => notifyResize?.());

    expect(widthOf()).toBe('');
  });

  it('拖过之后窗口变窄，宽度跟着夹回新的上限', () => {
    render(<Fixture options={{ initial: 800 }} />);
    measure({ area: 1000, pane: 800 });

    act(() => notifyResize?.());

    // 1000 −（另一侧下限 400）−（命中区 8）
    expect(widthOf()).toBe('592px');
  });

  it('可用宽度小到连两边的下限都装不下时，以被调面板的下限为准', () => {
    render(<Fixture options={{ initial: 800 }} />);
    measure({ area: 500, pane: 800 });

    act(() => notifyResize?.());

    expect(widthOf()).toBe('300px');
  });

  it('Home 到最窄、End 到最宽', () => {
    render(<Fixture options={{ initial: 500 }} />);
    measure({ area: 1000, pane: 500 });

    fireEvent.keyDown(bar(), { key: 'End' });
    expect(widthOf()).toBe('592px');

    fireEvent.keyDown(bar(), { key: 'Home' });
    expect(widthOf()).toBe('300px');
  });

  it('→ 一步 24px，且不越过下限', () => {
    render(<Fixture options={{ initial: 320 }} />);
    measure({ area: 1000, pane: 320 });

    fireEvent.keyDown(bar(), { key: 'ArrowRight' });
    expect(widthOf()).toBe('300px');

    fireEvent.keyDown(bar(), { key: 'ArrowRight' });
    expect(widthOf()).toBe('300px');
  });

  /** 没给缺省宽度时，第一次拖动得以面板此刻的实际宽度为起点，而不是从下限起跳。 */
  it('第一次拖动从面板当前宽度起算', () => {
    render(<Fixture />);
    measure({ area: 1400, pane: 620 });

    pointer('pointerDown', 900);
    pointer('pointerMove', 850);

    expect(widthOf()).toBe('670px');
  });

  it('另一个指针的移动不参与这次拖动', () => {
    render(<Fixture options={{ initial: 500 }} />);
    measure({ area: 1400, pane: 500 });

    pointer('pointerDown', 900);
    const stray = createEvent.pointerMove(bar());
    Object.defineProperty(stray, 'clientX', { value: 700 });
    Object.defineProperty(stray, 'pointerId', { value: 2 });
    fireEvent(bar(), stray);

    expect(widthOf()).toBe('500px');
  });

  /**
   * **窗口变窄之后量程要跟着变**，哪怕当前宽度还没超过新上限。
   *
   * 这一档是唯一需要「容器宽度也进状态」的路径：面板没变、当前宽度也不必夹，于是没有
   * 任何别的状态会变——不重渲染，`aria-valuemax` 就停在旧数上，读屏用户照着那个量程拖，
   * 中途撞墙。
   */
  it('只有容器变窄时，量程也跟着收', () => {
    render(<Fixture options={{ initial: 500 }} />);
    measure({ area: 1200, pane: 500 });
    act(() => notifyResize?.());
    expect(bar().getAttribute('aria-valuemax')).toBe('792');

    // 容器 1200 → 1000：当前宽度 500 仍在新上限 592 之内，一个像素都不用夹。
    measure({ area: 1000, pane: 500 });
    act(() => notifyResize?.());

    expect(widthOf()).toBe('500px');
    expect(bar().getAttribute('aria-valuemax')).toBe('592');
  });

  it('读屏拿得到范围与当前值', () => {
    render(<Fixture options={{ initial: 500 }} />);

    expect(bar().getAttribute('role')).toBe('separator');
    expect(bar().getAttribute('aria-orientation')).toBe('vertical');
    expect(bar().getAttribute('aria-valuemin')).toBe('300');
    expect(bar().getAttribute('aria-valuenow')).toBe('500');
  });

  /**
   * **没拖过也得有当前值。** `separator` 只要可聚焦，`aria-valuenow` 就是必需的；
   * 缺席时读屏用户 Tab 到的是一个有量程、没有读数的控件。缺省宽度归样式表管这件事
   * 不该传染到这里——那是"往 CSS 变量里写不写像素"的问题。
   */
  it('没给缺省宽度时，当前值取面板此刻的实际宽度', () => {
    render(<Fixture />);
    measure({ area: 1400, pane: 620 });
    act(() => notifyResize?.());

    expect(bar().getAttribute('aria-valuenow')).toBe('620');
  });

  /**
   * **上限报的是此刻真能拖到的那个数**，不是那个常量：容器只有 1000px 时，
   * 被调面板最宽 592（扣掉另一侧 400 与命中区 8），而常量是 900。
   * 报常量对读屏是一句假话——他照着量程拖，到 592 就停住了。
   */
  it('上限报的是算出来的那个，不是常量', () => {
    render(<Fixture options={{ initial: 500 }} />);
    measure({ area: 1000, pane: 500 });
    act(() => notifyResize?.());

    expect(bar().getAttribute('aria-valuemax')).toBe('592');
  });
});

/*
 * **渲染期不读布局。** 对话区那一份挂在每帧都重渲的树上：渲染里读 `clientWidth`，只要
 * 上一帧的提交改过 DOM，就会逼浏览器当场把整条转录排一遍版。读屏要的两个数取观察器
 * 已经量好的那一份；拖动那一刻照旧现读（那是"慢一拍"真正要防的地方）。
 */
describe('渲染期不读布局', () => {
  it('父组件重渲时一次都不读容器与面板的宽度', () => {
    let reads = 0;
    let rerenderFixture = (): void => undefined;
    function Parent() {
      const [tick, setTick] = useState(0);
      rerenderFixture = () => setTick((value) => value + 1);
      return (
        <div data-tick={tick}>
          <Fixture />
        </div>
      );
    }
    render(<Parent />);
    for (const node of [content(), screen.getByTestId('pane')]) {
      Object.defineProperty(node, 'clientWidth', {
        configurable: true,
        get: () => {
          reads += 1;
          return 1200;
        },
      });
    }
    act(() => notifyResize?.());
    reads = 0;
    act(() => rerenderFixture());
    act(() => rerenderFixture());
    expect(reads).toBe(0);
    expect(bar().getAttribute('aria-valuemax')).toBe('792');
  });
});
