import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_COMPOSER_WALLPAPER_SHOTS'];
const transparentColor = /\/(?:\s*0\.[\d]+)|rgba\([^)]*,\s*0\.[\d]+\)/u;
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('图片主题下的输入坞', () => {
  it.each(['light', 'dark'] as const)('%s 图片主题透出壁纸，普通主题保持实底', async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 550 } });
    try {
      await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=${scheme}&wallpaper=on`);
      const composer = page.locator('[data-composer-body="true"]');
      await composer.waitFor();
      const wallpaper = await composer.evaluate((element) => {
        const style = getComputedStyle(element, '::before');
        return { background: style.backgroundColor, blur: style.backdropFilter };
      });
      expect(wallpaper.blur).not.toBe('none');
      expect(wallpaper.background).toMatch(transparentColor);
      if (shots !== undefined) {
        await page.screenshot({ path: path.join(shots, `${scheme}-wallpaper.png`) });
      }

      await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=${scheme}`);
      await composer.waitFor();
      const normal = await composer.evaluate((element) => {
        const style = getComputedStyle(element, '::before');
        return { background: style.backgroundColor, blur: style.backdropFilter };
      });
      expect(normal.blur).toBe('none');
      expect(normal.background).not.toMatch(transparentColor);
      if (shots !== undefined) {
        await page.screenshot({ path: path.join(shots, `${scheme}-plain.png`) });
      }
    } finally {
      await page.close();
    }
  });

  it('高对比度时恢复实底', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=dark&wallpaper=on`);
      const composer = page.locator('[data-composer-body="true"]');
      await composer.waitFor();
      const before = await composer.evaluate(
        (element) => getComputedStyle(element, '::before').backdropFilter,
      );
      expect(before).not.toBe('none');
      await page.emulateMedia({ contrast: 'more' });
      const after = await composer.evaluate((element) => {
        const style = getComputedStyle(element, '::before');
        return { background: style.backgroundColor, blur: style.backdropFilter };
      });
      expect(after.blur).toBe('none');
      expect(after.background).not.toMatch(transparentColor);
    } finally {
      await page.close();
    }
  });

  it('降低透明度偏好时恢复实底', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=dark&wallpaper=on`);
      const composer = page.locator('[data-composer-body="true"]');
      await composer.waitFor();
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
      });
      expect(
        await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches),
      ).toBe(true);
      const fallback = await composer.evaluate((element) => {
        const style = getComputedStyle(element, '::before');
        return { background: style.backgroundColor, blur: style.backdropFilter };
      });
      expect(fallback.blur).toBe('none');
      expect(fallback.background).not.toMatch(transparentColor);
    } finally {
      await page.close();
    }
  });

  it('转录正文滑入输入坞背后时保留模糊衬底', async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 550 } });
    try {
      await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=dark&wallpaper=on`);
      const transcript = page.locator('[data-transcript-under-composer="true"]');
      const composer = page.locator('[data-composer-body="true"]');
      await composer.waitFor();
      const [textBounds, composerBounds] = await Promise.all([
        transcript.boundingBox(),
        composer.boundingBox(),
      ]);
      expect(textBounds).not.toBeNull();
      expect(composerBounds).not.toBeNull();
      expect(textBounds!.y + textBounds!.height).toBeGreaterThan(composerBounds!.y);
      expect(textBounds!.y).toBeLessThan(composerBounds!.y + composerBounds!.height);
      expect(
        await composer.evaluate((element) => getComputedStyle(element, '::before').backdropFilter),
      ).not.toBe('none');
      if (shots !== undefined) {
        await page.screenshot({ path: path.join(shots, 'dark-wallpaper-transcript.png') });
      }
    } finally {
      await page.close();
    }
  });

  it('窄窗口下键盘焦点仍进入输入区，输入坞不溢出视口', async () => {
    const page = await browser.newPage({ viewport: { width: 430, height: 550 } });
    try {
      await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=dark&wallpaper=on`);
      const composer = page.locator('[data-composer-body="true"]');
      await composer.waitFor();
      const editor = page.locator('[contenteditable="true"]').first();
      await editor.focus();
      expect(await editor.evaluate((element) => document.activeElement === element)).toBe(true);
      const bounds = await composer.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds?.x).toBeGreaterThanOrEqual(0);
      expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(430);
    } finally {
      await page.close();
    }
  });
});
