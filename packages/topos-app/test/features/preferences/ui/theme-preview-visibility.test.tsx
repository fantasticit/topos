import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ThemeCenter } from '@/features/preferences/ui/ThemeCenter.js';
import { NATIVE_SKIN, type SkinManifest } from '@/shared/theme/skin.js';

let observer: IntersectionObserverCallback | undefined;

class PreviewObserver {
  constructor(callback: IntersectionObserverCallback) {
    observer = callback;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  observer = undefined;
});

function entryOf(target: Element, visible: boolean): IntersectionObserverEntry {
  const rect = target.getBoundingClientRect();
  return {
    target,
    isIntersecting: visible,
    boundingClientRect: rect,
    intersectionRect: rect,
    rootBounds: rect,
    intersectionRatio: visible ? 1 : 0,
    time: 0,
  };
}

it('主题较多时只挂载视口附近的壁纸，滚离后释放，卡片仍可选择', () => {
  vi.stubGlobal('IntersectionObserver', PreviewObserver);
  const skins: SkinManifest[] = Array.from({ length: 24 }, (_, index) => ({
    ...NATIVE_SKIN,
    id: `user-${index}`,
    name: `主题 ${index}`,
    origin: 'user',
    hero: `data:image/png;base64,${'A'.repeat(128_000)}${index}`,
  }));
  const dispatch = vi.fn();
  const view = render(
    <ThemeCenter
      scheme="light"
      font=""
      typeSize={14}
      monoFont=""
      codeSize={13}
      motion="system"
      fontSmoothing
      skin={NATIVE_SKIN}
      skins={skins}
      dispatch={dispatch}
    />,
  );
  const previews = [...view.container.querySelectorAll<HTMLElement>('[data-skin-preview]')];
  const pictured = previews.find((node) => node.dataset.skinPreview === skins[0]?.id);
  expect(pictured).toBeDefined();
  expect(previews.filter((node) => node.style.backgroundImage !== '')).toHaveLength(0);

  act(() => {
    observer?.([entryOf(pictured!, true)], {} as IntersectionObserver);
  });
  expect(pictured?.style.backgroundImage).not.toBe('');
  expect(previews.filter((node) => node.style.backgroundImage !== '')).toHaveLength(1);

  act(() => {
    observer?.([entryOf(pictured!, false)], {} as IntersectionObserver);
  });
  expect(pictured?.style.backgroundImage).toBe('');
  pictured
    ?.closest('[data-skin-option]')
    ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'skin', skin: skins[0] });
});
