import { describe, expect, it } from 'vitest';
import { bundledWallpapers, readBundledWallpaper } from '@/bundled-media.js';

describe('随包壁纸资源', () => {
  it('目录来自实际分发字节，未知标识不能读取任意文件', async () => {
    const items = await bundledWallpapers();
    expect(items).toHaveLength(10);
    for (const item of items) {
      expect(item.bytes).toBeGreaterThan(0);
      expect(item.digest).toMatch(/^[a-f0-9]{64}$/);
      expect(
        (await readBundledWallpaper(item.id)).dataUrl.startsWith(`data:${item.mimeType};base64,`),
      ).toBe(true);
    }
    await expect(readBundledWallpaper('../package.json')).rejects.toThrow('MEDIA_NOT_FOUND');
  });
});

it('缩略图独立于全尺寸资源，选择器不传输完整背景字节', async () => {
  const full = await readBundledWallpaper('bundled:morning');
  const preview = await readBundledWallpaper('bundled:morning', true);
  expect(preview.bytes).toBeLessThan(full.bytes);
  expect(preview.digest).not.toBe(full.digest);
});

it('目录只读取缩略图，完整资源仅在单张读取时加载', async () => {
  const items = await bundledWallpapers();
  const preview = await readBundledWallpaper(items[0]!.id, true);
  const full = await readBundledWallpaper(items[0]!.id);
  expect(items[0]!.bytes).toBe(preview.bytes);
  expect(items[0]!.digest).toBe(preview.digest);
  expect(items[0]!.bytes).toBeLessThan(full.bytes);
});

it('每张内置资源在目录与实际读取中携带同一合法焦点', async () => {
  for (const item of await bundledWallpapers()) {
    const full = await readBundledWallpaper(item.id);
    expect(full.focalPoint).toEqual(item.focalPoint);
    expect(full.focalPoint.x).toBeGreaterThanOrEqual(0);
    expect(full.focalPoint.x).toBeLessThanOrEqual(1);
    expect(full.focalPoint.y).toBeGreaterThanOrEqual(0);
    expect(full.focalPoint.y).toBeLessThanOrEqual(1);
  }
});
