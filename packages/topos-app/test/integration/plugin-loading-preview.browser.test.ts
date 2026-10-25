import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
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

it('深色页面加载态有可见状态，紧凑浮层不扩张', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/plugin-loading-preview.html`);
    await page.getByRole('status').waitFor();
    const pageShot = process.env['TOPOS_PLUGIN_LOADING_SHOTS'];
    if (pageShot !== undefined) {
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', pageShot), 'acceptance-loading-dark.png'),
      });
    }
    await page.goto(`${baseUrl}test/plugin-loading-preview.html?layout=popover`);
    const status = page.getByRole('status');
    await status.waitFor();
    expect(await status.isVisible()).toBe(true);
    const height = await page
      .locator('[data-surface-layout="popover"]')
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(height).toBeLessThanOrEqual(64);
  } finally {
    await page.close();
  }
});
