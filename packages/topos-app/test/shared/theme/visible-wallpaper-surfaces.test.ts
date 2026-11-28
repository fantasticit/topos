import { afterEach, expect, it, vi } from 'vitest';
import { observeWallpaperSurfaces } from '@topos/ui/shared/theme/visible-wallpaper-surfaces.js';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
it('只给相交表面启用采样，同一文档共用观察器并在最后释放', () => {
  let receive: IntersectionObserverCallback = () => undefined;
  const observe = vi.fn(),
    disconnect = vi.fn();
  const create = vi.fn((callback: IntersectionObserverCallback) => {
    receive = callback;
    return { observe, disconnect, unobserve: vi.fn() };
  });
  vi.stubGlobal('IntersectionObserver', create);
  const card = document.createElement('article');
  card.setAttribute('data-wallpaper-surface', '');
  document.body.append(card);
  const first = observeWallpaperSurfaces(document),
    second = observeWallpaperSurfaces(document);
  expect(create).toHaveBeenCalledOnce();
  expect(observe).toHaveBeenCalledWith(card);
  const emit = (isIntersecting: boolean) =>
    receive(
      [
        {
          target: card,
          isIntersecting,
          boundingClientRect: card.getBoundingClientRect(),
          intersectionRect: card.getBoundingClientRect(),
          intersectionRatio: isIntersecting ? 1 : 0,
          rootBounds: null,
          time: 0,
        },
      ],
      {} as IntersectionObserver,
    );
  emit(true);
  expect(card.hasAttribute('data-wallpaper-visible')).toBe(true);
  emit(false);
  expect(card.hasAttribute('data-wallpaper-visible')).toBe(false);
  first();
  expect(disconnect).not.toHaveBeenCalled();
  emit(true);
  second();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(card.hasAttribute('data-wallpaper-visible')).toBe(false);
});
