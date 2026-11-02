import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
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

it('上报高度传至真实分区承载器和 iframe，内容末端可见', async () => {
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${baseUrl}test/plugin-inline-height.html`);
    await page.locator('[data-section-state="ready"]').waitFor();
    const body = page.locator('[data-inspector-body="true"]');
    const surface = body.locator('[data-surface-layout="inline"]');
    const frame = surface.locator('iframe');
    await expect.poll(async () => (await frame.boundingBox())?.height).toBe(700);
    const [bodyBox, surfaceBox, frameBox] = await Promise.all([
      body.boundingBox(),
      surface.boundingBox(),
      frame.boundingBox(),
    ]);
    expect(bodyBox?.height).toBe(700);
    expect(surfaceBox?.height).toBe(700);
    expect(frameBox?.height).toBe(700);
    const bottom = await page
      .frameLocator('iframe[data-plugin-surface="fixture-section"]')
      .locator('[data-content-bottom]')
      .evaluate((element) => element.getBoundingClientRect().bottom);
    expect(bottom).toBeLessThanOrEqual(frameBox!.height);
    expect(bottom).toBeGreaterThan(150);

    for (const height of [96, 30, 0]) {
      await page
        .frameLocator('iframe[data-plugin-surface="fixture-section"]')
        .locator('[data-content]')
        .evaluate((element, nextHeight) => {
          (element as HTMLElement).style.height = `${String(nextHeight)}px`;
        }, height);
      await expect.poll(async () => (await body.boundingBox())?.height).toBe(height);
      await expect.poll(async () => (await surface.boundingBox())?.height).toBe(height);
      await expect.poll(async () => (await frame.boundingBox())?.height).toBe(height);
      const followingAction = page.locator('[data-following-action="true"]');
      expect(
        await followingAction.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return (
            document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) ===
            element
          );
        }),
      ).toBe(true);
    }
  } finally {
    await page.close();
  }
});
