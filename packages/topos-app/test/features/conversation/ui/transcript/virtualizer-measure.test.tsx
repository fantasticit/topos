import { act, cleanup, render } from '@testing-library/react';
import { useCallback } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTranscriptVirtualizer } from '@/features/conversation/ui/transcript/use-transcript-virtualizer.js';

/*
 * 守的不变量：流式时 DOM 每变一次，不再对所有已挂载轮次强制布局。只量发生变化的那一轮，
 * 同一帧里的多次变化合并成一次测量。判据是测量调用次数。
 */
const keys = Array.from({ length: 8 }, (_, index) => `turn-${String(index)}`);
const estimateSize = () => 100;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup() {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  const measured: string[] = [];
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  function fakeRect(this: HTMLElement): DOMRect {
    if (this.dataset.virtualIndex !== undefined) {
      measured.push(this.dataset.virtualIndex);
      return { top: 0, height: 100 + (this.textContent?.length ?? 0) } as DOMRect;
    }
    return realRect.call(this);
  }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(fakeRect);
  const pane = document.createElement('div');
  Object.defineProperties(pane, {
    clientHeight: { get: () => 2000 },
    scrollHeight: { get: () => 2000 },
  });
  document.body.append(pane);
  function Fixture() {
    const virtual = useTranscriptVirtualizer({ keys, estimateSize });
    virtual.setPane(pane);
    const { measureElement } = virtual;
    return (
      <div ref={virtual.setCanvas}>
        {virtual.visibleItems.map((item) => (
          <Turn key={item.key} index={item.index} measure={measureElement} />
        ))}
      </div>
    );
  }
  function Turn(props: {
    index: number;
    measure: (index: number, node: HTMLElement | null) => void;
  }) {
    const { index, measure } = props;
    // 与 `VirtualTurn` 一样钉住 ref 回调，不让每次重渲都重新挂一遍测量。
    const ref = useCallback(
      (node: HTMLDivElement | null) => measure(index, node),
      [index, measure],
    );
    return (
      <div data-virtual-index={index} ref={ref}>
        <p>正文 {index}</p>
      </div>
    );
  }
  const view = render(<Fixture />, { container: pane });
  const runFrames = () =>
    act(() => {
      frames.splice(0).forEach((callback) => callback(0));
    });
  return { view, measured, runFrames };
}

it('一轮正文变化只测量这一轮，同一帧内的多次变化合并成一次', async () => {
  const fixture = setup();
  fixture.runFrames();
  const paragraph = fixture.view.container.querySelector('[data-virtual-index="7"] p')!;
  fixture.measured.length = 0;
  await act(async () => {
    paragraph.textContent = '正文 7 多一些';
    await Promise.resolve();
    paragraph.textContent = '正文 7 再多一些';
    await Promise.resolve();
  });
  fixture.runFrames();
  expect(fixture.measured).toEqual(['7']);
});
