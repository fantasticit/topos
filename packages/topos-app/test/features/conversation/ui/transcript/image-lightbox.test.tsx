/**
 * **放大层：一份组件，两条独立的横条。**
 *
 * 用户报的是两条几何缺陷：贴着图片底边那条黑带**布局不稳**（位置随图片宽高变）、
 * **颜色不稳**（半透明压在图上，深浅随图变）。修法是把标题栏与工具条钉在浮层上而
 * 不是图片上——因此这里的判据是**它们不是图片那一层的后代**，而不是它们长什么样。
 */
import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ImageLightbox } from '@/shared/ui/ImageLightbox.js';

it('图片层关闭交互后保留退场，动画结束移除并支持重新打开', () => {
  const close = vi.fn();
  const content = (open: boolean) => (
    <ImageLightbox
      open={open}
      items={[{ id: 'one', name: 'one' }]}
      index={0}
      onIndex={() => undefined}
      onClose={close}
    />
  );
  const view = render(content(true));
  const overlay = document.querySelector('[data-image-lightbox]')!;
  fireEvent.keyDown(overlay, { key: 'Escape' });
  expect(close).toHaveBeenCalledTimes(1);
  view.rerender(content(false));
  expect(overlay.isConnected).toBe(true);
  expect(overlay.closest('[inert]')).not.toBeNull();
  fireEvent.animationEnd(overlay);
  expect(document.querySelector('[data-image-lightbox]')).toBeNull();
  view.rerender(content(true));
  expect(document.querySelector('[data-image-lightbox]')).not.toBeNull();
  view.unmount();
});

it('标题栏与工具条钉在浮层上，不随图片那一层走', () => {
  const view = render(
    <ImageLightbox
      items={[{ id: 'one', name: 'one.png', src: 'data:image/png;base64,AA' }]}
      index={0}
      onIndex={() => undefined}
      onClose={() => undefined}
    />,
  );
  const frame = document.querySelector('[data-image-lightbox-frame]')!;
  for (const hook of ['[data-image-lightbox-facts]', '[data-image-lightbox-toolbar]']) {
    const bar = document.querySelector(hook)!;
    expect(bar).not.toBeNull();
    expect(frame.contains(bar)).toBe(false);
  }
  view.unmount();
});

it('放大、缩小与复位改的是同一张图的变形，到头的那一颗点不动', () => {
  const view = render(
    <ImageLightbox
      items={[{ id: 'one', name: 'one.png', src: 'data:image/png;base64,AA' }]}
      index={0}
      onIndex={() => undefined}
      onClose={() => undefined}
    />,
  );
  const shot = () => document.querySelector('[data-image-lightbox-source]')!;
  const act = (hook: string) =>
    fireEvent.click(document.querySelector(`[data-image-lightbox-action="${hook}"]`)!);
  const rest = shot().getAttribute('style');

  act('zoom-in');
  const zoomed = shot().getAttribute('style');
  expect(zoomed).not.toBe(rest);

  act('rotate-right');
  expect(shot().getAttribute('style')).not.toBe(zoomed);

  fireEvent.click(document.querySelector('[data-image-lightbox-zoom]')!);
  expect(shot().getAttribute('style')).toBe(rest);

  for (let step = 0; step < 4; step += 1) {
    act('zoom-out');
  }
  const floor = shot().getAttribute('style');
  act('zoom-out');
  expect(shot().getAttribute('style')).toBe(floor);
  view.unmount();
});

it('只有一张时不摆翻页，多于一张才摆', () => {
  const one = [{ id: 'a', name: 'a.png' }];
  const view = render(
    <ImageLightbox items={one} index={0} onIndex={() => undefined} onClose={() => undefined} />,
  );
  expect(document.querySelector('[data-image-lightbox-step]')).toBeNull();
  view.rerender(
    <ImageLightbox
      items={[...one, { id: 'b', name: 'b.png' }]}
      index={0}
      onIndex={() => undefined}
      onClose={() => undefined}
    />,
  );
  expect(document.querySelectorAll('[data-image-lightbox-step]')).toHaveLength(2);
  view.unmount();
});
