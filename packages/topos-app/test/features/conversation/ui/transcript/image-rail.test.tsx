/**
 * **图片轨两端那两颗翻页钮。**
 *
 * 判据是「这一头还有没有东西」，不是「总共几张」——轨的宽度由窗口决定，五张图在宽屏上
 * 可能一眼看完，那时两颗钮都不该出现（一颗点了什么都不会发生的钮比没有更糟）。
 *
 * jsdom 没有布局：`scrollWidth` / `clientWidth` 恒为 0，于是"还有没有东西"永远答不。
 * 所以这里**自己造那几个读数**——它们正是这段判断唯一的输入，造出来测的还是同一件事。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ImageArtifactGrid } from '@/features/conversation/ui/transcript/ImageArtifactGrid.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

afterEach(cleanup);

function row(id: string): GuiRow {
  return { id: `artifact-${id}`, kind: 'artifact', seq: 1, name: `${id}.png` } as GuiRow;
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
  render(<ImageArtifactGrid rows={[row('a'), row('b'), row('c')]} />);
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
