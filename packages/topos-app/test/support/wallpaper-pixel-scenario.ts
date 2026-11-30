import type { Page } from 'playwright';
import type { BackgroundResource } from '@/features/preferences/model/background-resource.js';
import type { WallpaperFixtureState } from '@/../test/wallpaper-pixels-preview.js';

export const WALLPAPER_CASES = [1280, 600].flatMap((width) =>
  (['light', 'dark'] as const).flatMap((scheme) =>
    [0, 1, 2].map((resource) => ({ width, scheme, resource })),
  ),
);
export type WallpaperPixelPage = Pick<Page, 'setViewportSize' | 'evaluate' | 'screenshot'>;

/** 同一幅已解码图片的显示与隐藏必须改变最终屏幕字节，不能只检查节点或资源地址。 */
export async function wallpaperChangesPixels(
  page: WallpaperPixelPage,
  state: WallpaperFixtureState & { readonly width: number },
): Promise<boolean> {
  await page.setViewportSize({ width: state.width, height: 800 });
  await page.evaluate(async (next: WallpaperFixtureState) => {
    await window.setWallpaperForTest!(next);
    const image = document.querySelector<HTMLImageElement>('[data-background-preview-layer] img');
    if (image === null) {
      throw new Error('真实背景层没有挂载图片');
    }
    await image.decode();
  }, state);
  const capture = {
    animations: 'disabled' as const,
    clip: { x: 0, y: 700, width: state.width, height: 80 },
  };
  const rendered = await page.screenshot(capture);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-background-preview-layer] img')!.style.visibility =
      'hidden';
  });
  try {
    const hidden = await page.screenshot(capture);
    return !rendered.equals(hidden);
  } finally {
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('[data-background-preview-layer] img')!.style.visibility =
        '';
    });
  }
}

export function wallpaperResources(images: readonly string[]): readonly BackgroundResource[] {
  return [
    {
      id: 'fixture:first',
      kind: 'image',
      src: images[0]!,
      playback: 'static',
      visibility: 58,
      blur: 0,
    },
    {
      id: 'fixture:second',
      kind: 'image',
      src: images[1]!,
      playback: 'static',
      visibility: 58,
      blur: 0,
    },
    {
      id: 'fixture:poster',
      kind: 'video',
      poster: images[1]!,
      src: 'data:video/mp4;base64,',
      playback: 'static',
      visibility: 58,
      blur: 0,
    },
  ];
}
