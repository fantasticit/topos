import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';
import { createServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof chromium.launch>>;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    resolve: { alias: { ...TEST_ALIAS } },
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

for (const width of [1100, 560]) {
  for (const scheme of ['light', 'dark']) {
    it(`${scheme} ${width}px 长列表滚动时工具条离开视口，任务行不被覆盖`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 450 } });
      await page.goto(`${baseUrl}test/archived-toolbar.html`);
      await page.evaluate((value) => {
        document.documentElement.dataset.scheme = value;
      }, scheme);
      await page.keyboard.press('Tab');
      expect(
        await page
          .locator('input[aria-label="搜索"]')
          .evaluate((node) => node === document.activeElement),
      ).toBe(true);
      await page.screenshot({ path: `/tmp/topos-archive-toolbar-${scheme}-${width}-top.png` });
      await page.locator('[data-row="10"]').scrollIntoViewIfNeeded();
      const tools = await page.locator('[data-archive-tools]').boundingBox();
      const row = await page.locator('[data-row="10"]').boundingBox();
      expect((tools?.y ?? 0) + (tools?.height ?? 0)).toBeLessThanOrEqual(0);
      expect(row?.y).toBeGreaterThanOrEqual(0);
      await page.screenshot({ path: `/tmp/topos-archive-toolbar-${scheme}-${width}.png` });
      await page.close();
    });
  }
}
