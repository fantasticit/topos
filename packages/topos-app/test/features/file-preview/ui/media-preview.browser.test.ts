import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('真实浏览器可建立音视频播放器并在亮暗、窄窗保留控件', async () => {
  for (const [width, scheme] of [
    [1200, 'light'],
    [1200, 'dark'],
    [700, 'light'],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      page.on('pageerror', (error) => process.stderr.write(`${error.message}\n`));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          process.stderr.write(`${message.text()}\n`);
        }
      });
      await page.goto(`${baseUrl}gallery/media-preview.html?scheme=${scheme}`);
      await page.locator('video').waitFor();
      await page.locator('audio').waitFor({ state: 'attached' });
      expect(
        await page.locator('video').evaluate((media) => (media as HTMLVideoElement).autoplay),
      ).toBe(false);
      expect(
        await page.locator('audio').evaluate((media) => (media as HTMLAudioElement).autoplay),
      ).toBe(false);
      expect(await page.locator('[data-preview-media-state="failed"]').count()).toBe(0);
      expect(await page.getByRole('button', { name: '播放音频' }).isVisible()).toBe(true);
      expect(
        await page.locator('audio').evaluate((media) => (media as HTMLAudioElement).tabIndex),
      ).toBe(-1);
      const overflow = await page
        .locator('[data-preview-media="audio"]')
        .evaluate((element) => element.scrollWidth > element.clientWidth);
      expect(overflow).toBe(false);
      if (width === 1200 && scheme === 'light') {
        await page.locator('[data-preview-media="video"] xg-start').click();
        await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 0);
        await page.getByRole('button', { name: '播放音频' }).click();
        await page.getByRole('button', { name: '暂停音频' }).waitFor();
        await page.waitForFunction(() => (document.querySelector('audio')?.currentTime ?? 0) > 0);
        await page.getByRole('button', { name: '暂停音频' }).click();
        expect(
          await page.locator('audio').evaluate((media) => (media as HTMLAudioElement).paused),
        ).toBe(true);
      }
      if (process.env.CAPTURE_MEDIA === '1') {
        await page.screenshot({
          path: path.resolve(
            root,
            `../../openspec/changes/topos-media-preview-xgplayer/assets/acceptance-${scheme}-${width}.png`,
          ),
        });
      }
    } finally {
      await page.close();
    }
  }
}, 60_000);
