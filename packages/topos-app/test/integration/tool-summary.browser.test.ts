/**
 * 工具调用摘要在真浏览器里的前后对照（design §23.8，G2 / U4）。
 *
 * 设了 `TOPOS_TOOL_SUMMARY_SHOTS=<目录>` 时把亮/暗两帧写进那个目录，供与切片之前的
 * 同一页逐像素对照。不设时只断言两张卡都摆出了摘要。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_TOOL_SUMMARY_SHOTS'];
/** 前后对照时传入真实 owner 的工具名与图标（`names=…&icon=…`），平台包里不写死。 */
const extraQuery = process.env['TOPOS_TOOL_SUMMARY_QUERY'] ?? '';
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
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('工具调用摘要', () => {
  it.each(['light', 'dark'])('两种帧序的工具卡都摆出摘要（%s）', async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 720, height: 240 } });
    try {
      page.on('pageerror', (error) => console.error(error));
      const url = `${baseUrl}test/tool-summary.html?scheme=${scheme}${extraQuery === '' ? '' : `&${extraQuery}`}`;
      await page.goto(url, { timeout: 20_000 });
      const shot = page.locator('[data-tool-summary-shot]');
      await shot.waitFor();
      expect(await page.locator('[data-row="tool"]').count()).toBe(2);
      expect(await page.locator('[data-row="tool"] [data-process-summary]').count()).toBe(2);
      if (shots !== undefined) {
        await shot.screenshot({ path: path.join(shots, `tool-summary-${scheme}.png`) });
      }
    } finally {
      await page.close();
    }
  });
});
