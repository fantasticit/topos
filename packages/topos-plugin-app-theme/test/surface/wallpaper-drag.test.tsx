// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { WallpaperVisibility } from '@/surface/WallpaperVisibility.js';
import { EMPTY_MEDIA } from '@/media-types.js';
const slider = vi.hoisted(() => ({
  change: (_value: number) => {},
  complete: (_value: number) => {},
}));
vi.mock('antd', async (load) => ({
  ...(await load<typeof import('antd')>()),
  Slider: (props: { onChange(value: number): void; onChangeComplete(value: number): void }) => {
    slider.change = props.onChange;
    slider.complete = props.onChangeComplete;
    return null;
  },
}));
vi.mock('@topos/ui/shared/theme/use-wallpaper-contrast.js', () => ({
  useWallpaperVisibilityLimit: () => 80,
}));
vi.mock('@topos/ui/shared/theme/use-scheme.js', () => ({ useColorScheme: () => 'light' }));
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--background-preview-visibility');
});
it('拖动不持久化，帧内预览只更新一次；松手持久化一次', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const persist = vi.fn(async () => undefined);
  const callControl = vi.fn();
  const element = document.createElement('div');
  document.body.append(element);
  const root = createRoot(element);
  try {
    await act(async () =>
      root.render(
        <WallpaperVisibility
          value={{ ...EMPTY_MEDIA, selectedId: null }}
          client={{ callControl } as unknown as PluginSurfaceClient}
          onChange={persist}
        />,
      ),
    );
    await act(async () => {
      for (let value = 10; value < 60; value++) {
        slider.change(value);
      }
    });
    expect(persist).not.toHaveBeenCalled();
    expect(callControl).not.toHaveBeenCalled();
    expect(frame).toBeTypeOf('function');
    await act(async () => frame?.(0));
    await act(async () => slider.complete(59));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({ visibility: 59 }));
  } finally {
    await act(async () => root.unmount());
    element.remove();
  }
});
