import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, expect, it } from 'vitest';
import { useTranscriptVirtualizer } from '@/features/conversation/ui/transcript/use-transcript-virtualizer.js';
import { ScrollToLatest } from '@/features/conversation/ui/transcript/ScrollToLatest.js';

const OriginalObserver = globalThis.ResizeObserver;
const keys = ['history'];
const estimateSize = () => 1000;
afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = OriginalObserver;
});

function setup(mode: 'virtual' | 'watcher' | 'both') {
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
  let top = mode === 'watcher' ? 400 : 0;
  const pane = document.createElement('div');
  const canvas = document.createElement('div');
  canvas.dataset.virtualIndex = '0';
  const header = document.createElement('button');
  header.setAttribute('aria-expanded', 'false');
  header.setAttribute('data-process-toggle', '');
  canvas.append(header);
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
    virtual.setPane(mode === 'watcher' ? null : pane);
    virtual.setCanvas(canvas);
    const { measureElement } = virtual;
    useLayoutEffect(() => {
      if (mode !== 'watcher') {
        measureElement(0, canvas);
      }
    }, [measureElement]);
    return mode === 'virtual' ? null : <ScrollToLatest pane={pane} stickKey={revision} />;
  }
  const view = render(<Fixture revision={0} />);
  expect(top).toBe(400);
  const grow = (nextHeight = 1400) =>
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
  return {
    header,
    pane,
    grow,
    top: () => top,
    readAway: () =>
      act(() => {
        // 离底阅读必须来自用户意图；只改位置不解除跟随（`scroll-follow.ts`）。
        fireEvent.wheel(pane, { deltaY: -300 });
        top = 100;
        fireEvent.scroll(pane);
        for (const observer of observers) {
          if (observer.targets.has(pane)) {
            observer.notify([]);
          }
        }
      }),
    nextFrame: () => view.rerender(<Fixture revision={1} />),
  };
}
for (const mode of ['virtual', 'watcher', 'both'] as const) {
  for (const input of ['click', 'keyboard'] as const) {
    it(`${mode}：${input} 展开静态历史时保持阅读位置`, () => {
      const fixture = setup(mode);
      if (input === 'click') {
        fireEvent.click(fixture.header);
      } else {
        fireEvent.keyDown(fixture.header, { key: 'Enter' });
      }
      fixture.grow();
      expect(fixture.top()).toBe(400);
    });
  }
  it(`${mode}：新转录帧恢复跟随资格`, () => {
    const fixture = setup(mode);
    fireEvent.click(fixture.header);
    fixture.nextFrame();
    fixture.grow();
    expect(fixture.top()).toBe(800);
  });
  it(`${mode}：离底阅读时新转录帧不抢位置`, () => {
    const fixture = setup(mode);
    fixture.readAway();
    fixture.nextFrame();
    fixture.grow();
    expect(fixture.top()).toBe(100);
  });
  it(`${mode}：未展开时流式增长仍贴底`, () => {
    const fixture = setup(mode);
    fixture.nextFrame();
    fixture.grow();
    expect(fixture.top()).toBe(800);
    fixture.grow(1800);
    expect(fixture.top()).toBe(1200);
  });
}
