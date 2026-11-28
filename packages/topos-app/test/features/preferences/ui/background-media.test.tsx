import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BackgroundMedia } from '@/features/preferences/ui/BackgroundMedia.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import type { BackgroundResource } from '@/features/preferences/model/background-resource.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('减少动态效果会暂停视频、释放对象 URL，静态封面继续可用', async () => {
  const createObjectURL = vi.fn(() => 'blob:local-media');
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ blob: async () => new Blob(['media']) })),
  );
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  const resource: BackgroundResource = {
    id: 'video',
    kind: 'video',
    playback: 'dynamic',
    visibility: 34,
    blur: 0,
    src: 'data:video/mp4;base64,AAAA',
    poster: 'data:image/png;base64,iVBORw==',
  };
  const appearance = { ...DEFAULT_APPEARANCE, scheme: 'light' as const, motion: 'system' as const };
  const onError = vi.fn();
  const view = render(
    <BackgroundMedia resource={resource} appearance={appearance} onError={onError} />,
  );
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  const video = document.querySelector('video')!;
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  view.rerender(
    <BackgroundMedia
      resource={resource}
      appearance={{ ...appearance, motion: 'reduce' }}
      onError={onError}
    />,
  );
  await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-media'));
  expect(pause).toHaveBeenCalledTimes(1);
  expect(video.hasAttribute('src')).toBe(false);
  expect(document.querySelector('video')).toBeNull();
  expect(document.querySelector('img')?.getAttribute('src')).toBe(resource.poster);
});

it('旧手动透明偏好不再隐藏壁纸，明确停用后恢复普通工作面', () => {
  const appearance = { ...DEFAULT_APPEARANCE, scheme: 'dark' as const, reduceTransparency: true };
  const resource: BackgroundResource = {
    id: 'image',
    kind: 'image',
    playback: 'static',
    visibility: 34,
    blur: 0,
    src: 'data:image/png;base64,iVBORw==',
  };
  const view = render(
    <BackgroundMedia resource={resource} appearance={appearance} onError={vi.fn()} />,
  );
  expect(document.documentElement.dataset.bgImage).toBe('on');
  view.rerender(
    <BackgroundMedia
      resource={{ ...resource, kind: 'none', visibility: 0 }}
      appearance={appearance}
      onError={vi.fn()}
    />,
  );
  expect(document.querySelector('img')).toBeNull();
  expect(document.documentElement.dataset.bgImage).toBe('off');
});

it('明暗默认可见度投影到同一合成入口，旧资源继续使用既有可见度', () => {
  const resource: BackgroundResource = {
    id: 'image',
    kind: 'image',
    playback: 'static',
    visibility: 37,
    darkVisibility: 27,
    blur: 0,
    src: 'data:image/png;base64,AAAA',
  };
  const appearance = { ...DEFAULT_APPEARANCE, scheme: 'light' as const };
  const onError = vi.fn();
  const view = render(
    <BackgroundMedia resource={resource} appearance={appearance} onError={onError} />,
  );
  expect(document.documentElement.style.getPropertyValue('--background-visibility')).toBe('0.37');
  view.rerender(
    <BackgroundMedia
      resource={resource}
      appearance={{ ...appearance, scheme: 'dark' }}
      onError={onError}
    />,
  );
  expect(document.documentElement.style.getPropertyValue('--background-visibility')).toBe('0.27');
  const legacy = { ...resource };
  delete (legacy as { darkVisibility?: number }).darkVisibility;
  view.rerender(
    <BackgroundMedia
      resource={legacy}
      appearance={{ ...appearance, scheme: 'dark' }}
      onError={onError}
    />,
  );
  expect(document.documentElement.style.getPropertyValue('--background-visibility')).toBe('0.37');
});
