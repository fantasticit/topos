import { afterEach, expect, it, vi } from 'vitest';
import { imageMeanRgb, imageVisibilityLimit } from '@/shared/theme/use-wallpaper-contrast.js';

afterEach(() => vi.unstubAllGlobals());
function imageFixture(data: Uint8ClampedArray) {
  const decode = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      decode = decode;
    },
  );
  vi.stubGlobal('document', {
    createElement: () => ({
      getContext: () => ({
        drawImage: vi.fn(),
        getImageData: () => ({ data }),
      }),
    }),
  });
  return decode;
}

it('同一图片的并发分析和后续读取共用结果', async () => {
  const decode = imageFixture(new Uint8ClampedArray([255, 128, 0, 255, 0, 128, 255, 255]));
  const first = imageMeanRgb('/sample-a.webp', 'light');
  const second = imageMeanRgb('/sample-a.webp', 'light');
  expect(await first).toEqual([0.5, 128 / 255, 0.5]);
  expect(await second).toEqual(await first);
  await imageMeanRgb('/sample-a.webp', 'light');
  expect(decode).toHaveBeenCalledTimes(1);
});

it('透明像素按当前模式合成，亮暗缓存互不混用', async () => {
  const decode = imageFixture(new Uint8ClampedArray([20, 40, 60, 0]));
  expect(await imageMeanRgb('/sample-alpha.webp', 'light')).toEqual([1, 1, 1]);
  expect(await imageMeanRgb('/sample-alpha.webp', 'dark')).toEqual([0, 0, 0]);
  expect(decode).toHaveBeenCalledTimes(2);
});

it('解码失败不保留失败缓存，下一次可以恢复', async () => {
  const decode = imageFixture(new Uint8ClampedArray([0, 0, 0, 255]));
  decode.mockRejectedValueOnce(new Error('解码失败'));
  await expect(imageMeanRgb('/sample-retry.webp', 'light')).rejects.toThrow();
  expect(await imageMeanRgb('/sample-retry.webp', 'light')).toEqual([0, 0, 0]);
  expect(decode).toHaveBeenCalledTimes(2);
});

it('上限缓存按壁纸身份与主题复用，资源替换后重新取样', async () => {
  const decode = imageFixture(new Uint8ClampedArray([128, 128, 128, 255]));
  const first = imageVisibilityLimit('/cache-a.webp', 'light', 'wallpaper-a');
  expect(imageVisibilityLimit('/cache-a.webp', 'light', 'wallpaper-a')).toBe(first);
  await first;
  await imageVisibilityLimit('/cache-a.webp', 'light', 'wallpaper-a');
  expect(decode).toHaveBeenCalledTimes(1);
  await imageVisibilityLimit('/cache-a.webp', 'dark', 'wallpaper-a');
  expect(decode).toHaveBeenCalledTimes(2);
  await imageVisibilityLimit('/cache-b.webp', 'light', 'wallpaper-a');
  expect(decode).toHaveBeenCalledTimes(3);
});
