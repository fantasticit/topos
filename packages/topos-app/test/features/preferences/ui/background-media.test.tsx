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
