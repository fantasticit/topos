/**
 * **图片轨两端那两颗翻页钮。**
 *
 * 判据是「这一头还有没有东西」，不是「总共几张」——轨的宽度由窗口决定，五张图在宽屏上
 * 可能一眼看完，那时两颗钮都不该出现（一颗点了什么都不会发生的钮比没有更糟）。
 *
 * jsdom 没有布局：`scrollWidth` / `clientWidth` 恒为 0，于是"还有没有东西"永远答不。
 * 所以这里**自己造那几个读数**——它们正是这段判断唯一的输入，造出来测的还是同一件事。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ImageFileGrid } from '@/features/conversation/ui/transcript/ImageFileGrid.js';
import { ThumbnailSourceProvider } from '@/features/conversation/ui/transcript/thumbnail-source.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

afterEach(cleanup);

function row(id: string): GuiRow {
  return { id: `file-${id}`, fileId: id, kind: 'file', seq: 1, name: `${id}.png` } as GuiRow;
}

/** 给这一节点安上一组几何读数。jsdom 里它们全是 0，而这段判断只看它们。 */
function layout(
  node: Element,
  box: { scrollWidth: number; clientWidth: number; scrollLeft: number },
) {
  for (const [key, value] of Object.entries(box)) {
    Object.defineProperty(node, key, { value, configurable: true });
  }
  fireEvent.scroll(node);
}

it('滚不动时两端都不摆钮；有余量才摆，点下去真的拨轨', () => {
  render(<ImageFileGrid rows={[row('a'), row('b'), row('c')]} />);
  const track = document.querySelector('[data-image-grid]')!;
  const scrollBy = vi.fn();
  Object.defineProperty(track, 'scrollBy', { value: scrollBy, configurable: true });

  layout(track, { scrollWidth: 400, clientWidth: 400, scrollLeft: 0 });
  expect(document.querySelector('[data-image-rail-step="start"]')).toBeNull();
  expect(document.querySelector('[data-image-rail-step="end"]')).toBeNull();

  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 0 });
  expect(document.querySelector('[data-image-rail-step="start"]')).toBeNull();
  const next = document.querySelector('[data-image-rail-step="end"]')!;
  fireEvent.click(next);
  expect(scrollBy).toHaveBeenCalledTimes(1);
  expect(scrollBy.mock.calls[0]?.[0]).toMatchObject({ left: 320 });

  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 1200 });
  expect(document.querySelector('[data-image-rail-step="start"]')).not.toBeNull();
  expect(document.querySelector('[data-image-rail-step="end"]')).toBeNull();
});

it('末端按钮卸载后聚焦已挂载的起点按钮，放大后聚焦首张图', async () => {
  render(
    <ThumbnailSourceProvider
      source={async () => ({ state: 'ready', mediaType: 'image/png', bytes: '' })}
    >
      <ImageFileGrid rows={[row('a'), row('b'), row('c')]} />
    </ThumbnailSourceProvider>,
  );
  await waitFor(() => expect(document.querySelector('[data-image-tile-open]')).not.toBeNull());
  const track = document.querySelector('[data-image-grid]')!;
  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 0 });
  const end = document.querySelector<HTMLElement>('[data-image-rail-step="end"]')!;
  end.focus();
  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 1200 });
  expect(document.activeElement).toBe(document.querySelector('[data-image-rail-step="start"]'));
  layout(track, { scrollWidth: 400, clientWidth: 400, scrollLeft: 0 });
  expect(document.activeElement).toBe(document.querySelector('[data-image-tile-open]'));
});

it('起点按钮卸载后聚焦已挂载的末端按钮', () => {
  render(<ImageFileGrid rows={[row('a'), row('b'), row('c')]} />);
  const track = document.querySelector('[data-image-grid]')!;
  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 1200 });
  document.querySelector<HTMLElement>('[data-image-rail-step="start"]')!.focus();
  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 0 });
  expect(document.activeElement).toBe(document.querySelector('[data-image-rail-step="end"]'));
});

it('边界提交前连续滚动不会抹掉待迁移焦点', () => {
  render(<ImageFileGrid rows={[row('a'), row('b'), row('c')]} />);
  const track = document.querySelector('[data-image-grid]')!;
  layout(track, { scrollWidth: 1600, clientWidth: 400, scrollLeft: 0 });
  document.querySelector<HTMLElement>('[data-image-rail-step="end"]')!.focus();
  act(() => {
    Object.defineProperty(track, 'scrollLeft', { value: 1200, configurable: true });
    fireEvent.scroll(track);
    document.querySelector<HTMLElement>('[data-image-rail-step="end"]')!.blur();
    fireEvent.scroll(track);
  });
  expect(document.activeElement).toBe(document.querySelector('[data-image-rail-step="start"]'));
});

it('子格从加载中变为文件行而轨道外盒不变时重新测量翻页边界', async () => {
  const observed = new Set<Element>();
  const previousObserver = globalThis.ResizeObserver;
  class TestResizeObserver {
    constructor(private readonly callback: ResizeObserverCallback) {
      notify = () => this.callback([], this as unknown as ResizeObserver);
    }
    observe(node: Element) {
      observed.add(node);
    }
    disconnect() {
      observed.clear();
    }
    unobserve(node: Element) {
      observed.delete(node);
    }
  }
  let notify: () => void = () => undefined;
  globalThis.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
  let release: (() => void) | undefined;
  const source = async (id: string) => {
    if (id === 'c') {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return { state: 'none' as const };
  };
  try {
    render(
      <ThumbnailSourceProvider source={source}>
        <ImageFileGrid rows={[row('a'), row('b'), row('c')]} />
      </ThumbnailSourceProvider>,
    );
    const track = document.querySelector('[data-image-grid]')!;
    layout(track, { scrollWidth: 720, clientWidth: 720, scrollLeft: 0 });
    expect(document.querySelector('[data-image-rail-step="end"]')).toBeNull();
    await act(async () => {
      release?.();
    });
    await waitFor(() =>
      expect(document.querySelectorAll('[data-image-tile-state="none"]')).toHaveLength(3),
    );
    Object.defineProperty(track, 'scrollWidth', { value: 852, configurable: true });
    if ([...observed].some((node) => node !== track)) {
      act(() => notify());
    }
    expect(document.querySelector('[data-image-rail-step="end"]')).not.toBeNull();
  } finally {
    cleanup();
    globalThis.ResizeObserver = previousObserver;
  }
});
