import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_LAST_TURN_SHOTS'];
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

it.each(['light', 'dark'])('成功后收起最后一轮并保留最终答复（%s）', async (scheme) => {
  const page = await browser.newPage({
    viewport: { width: scheme === 'dark' ? 480 : 960, height: 640 },
  });
  try {
    await page.goto(`${baseUrl}test/last-turn-settlement.html?scheme=${scheme}`);
    await page.locator('[data-row="tool"]').waitFor();
    expect(await page.locator('[data-turn-process-summary]').count()).toBe(0);
    await page.evaluate(() => window.settleLastTurn?.('ok'));
    const summary = page.locator('[data-turn-process-summary]');
    await summary.waitFor();
    expect(await summary.getAttribute('aria-expanded')).toBe('false');
    expect(await page.locator('[data-row="text"][data-role="assistant"]').count()).toBe(1);
    if (shots !== undefined) {
      await page.locator('[data-view="transcript"]').screenshot({
        path: path.join(shots, `last-turn-settlement-implementation-${scheme}-v1.png`),
        animations: 'disabled',
      });
    }
    await summary.click();
    expect(await page.locator('[data-row="tool"]').count()).toBe(1);
  } finally {
    await page.close();
  }
});

it('取消结局保留过程与耗时，不出现完成摘要', async () => {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  try {
    await page.goto(`${baseUrl}test/last-turn-settlement.html?scheme=light`);
    await page.locator('[data-row="tool"]').waitFor();
    await page.evaluate(() => window.settleLastTurn?.('interrupted'));
    await page.locator('[data-assistant-duration]').waitFor();
    expect(await page.locator('[data-turn-process-summary]').count()).toBe(0);
    expect(await page.locator('[data-row="tool"]').count()).toBe(1);
  } finally {
    await page.close();
  }
});
