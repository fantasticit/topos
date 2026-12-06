import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it } from 'vitest';
import { useTranscriptVirtualizer } from '@/features/conversation/ui/transcript/use-transcript-virtualizer.js';
import { ScrollToLatest } from '@/features/conversation/ui/transcript/ScrollToLatest.js';

/*
 * 守的不变量：贴底跟随只按用户意图解除。流式时往上滚一小格（不到旧的 32px 容差）
 * 也必须停得住；滚回底部（向下的意图 + 贴底）才恢复跟随。虚拟器与「滚动到最新」
 * 两个写 scrollTop 的地方都要服从同一个判据。
 */
const OriginalObserver = globalThis.ResizeObserver;
const keys = ['history'];
const estimateSize = () => 1000;
afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = OriginalObserver;
});

function setup() {
  const observers: Array<{
    targets: Set<Element>;
    notify: (entries: ResizeObserverEntry[]) => void;
  }> = [];
  globalThis.ResizeObserver = class {
    targets = new Set<Element>();
    constructor(callback: ResizeObserverCallback) {
      observers.push({ targets: this.targets, notify: (entries) => callback(entries, this) });
    }
    observe(target: Element) {
      this.targets.add(target);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
    }
    disconnect() {
      this.targets.clear();
    }
  };
  let height = 1000;
  let top = 0;
  const pane = document.createElement('div');
  const canvas = document.createElement('div');
  canvas.dataset.virtualIndex = '0';
  pane.append(canvas);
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
  pane.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  canvas.getBoundingClientRect = () => ({ top: -top, height }) as DOMRect;
  function Fixture({ revision }: { revision: number }) {
    const virtual = useTranscriptVirtualizer({ keys, estimateSize, followKey: revision });
    virtual.setPane(pane);
    virtual.setCanvas(canvas);
    const { measureElement } = virtual;
    useLayoutEffect(() => {
      measureElement(0, canvas);
    }, [measureElement]);
    return <ScrollToLatest pane={pane} stickKey={revision} />;
  }
  let revision = 0;
  const view = render(<Fixture revision={revision} />);
  const userScroll = (deltaY: number) =>
    act(() => {
      fireEvent.wheel(pane, { deltaY });
      top = Math.max(0, Math.min(top + deltaY, height - 600));
      fireEvent.scroll(pane);
      for (const observer of observers) {
        if (observer.targets.has(pane)) {
          observer.notify([]);
        }
      }
    });
  const stream = (nextHeight: number) => {
    revision += 1;
    view.rerender(<Fixture revision={revision} />);
    act(() => {
      height = nextHeight;
      for (const observer of observers) {
        if (observer.targets.has(canvas)) {
          observer.notify([
            {
              target: canvas,
              borderBoxSize: [{ blockSize: height }],
            } as unknown as ResizeObserverEntry,
          ]);
        }
      }
    });
  };
  return { pane, top: () => top, userScroll, stream };
}

it('流式时向上滚一小格就停住，后续内容不把视图拽回底部', () => {
  const fixture = setup();
  expect(fixture.top()).toBe(400);
  fixture.userScroll(-10);
  expect(fixture.top()).toBe(390);
  fixture.stream(1400);
  expect(fixture.top()).toBe(390);
  fixture.stream(1800);
  expect(fixture.top()).toBe(390);
});

it('离开跟随后「滚动到最新」出现，滚回底部即恢复跟随', () => {
  const fixture = setup();
  fixture.userScroll(-10);
  fixture.stream(1400);
  expect(document.querySelector('[data-scroll-latest]')).not.toBeNull();
  fixture.userScroll(5000);
  expect(fixture.top()).toBe(800);
  expect(document.querySelector('[data-scroll-latest]')).toBeNull();
  fixture.stream(1800);
  expect(fixture.top()).toBe(1200);
});

it('没有用户意图的滚动位置变化不解除跟随', () => {
  const fixture = setup();
  act(() => {
    fixture.pane.scrollTop = 100;
    fireEvent.scroll(fixture.pane);
  });
  fixture.stream(1400);
  expect(fixture.top()).toBe(800);
});

it('键盘向上翻页解除跟随', () => {
  const fixture = setup();
  act(() => {
    fireEvent.keyDown(fixture.pane, { key: 'PageUp' });
    fixture.pane.scrollTop = 380;
    fireEvent.scroll(fixture.pane);
  });
  fixture.stream(1400);
  expect(fixture.top()).toBe(380);
});
