import { describe, expect, it } from 'vitest';
import { bundledWallpapers, readBundledWallpaper } from '@/bundled-media.js';

describe('随包壁纸资源', () => {
  it('目录来自实际分发字节，未知标识不能读取任意文件', async () => {
    const items = await bundledWallpapers();
    expect(items).toHaveLength(5);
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
