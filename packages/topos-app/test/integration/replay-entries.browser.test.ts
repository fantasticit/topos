/**
 * 诊断页回放条目在真浏览器里的前后对照（硬切 C1，design §23.11）。
 *
 * `TOPOS_REPLAY_ENTRIES_FILE=<json>` 注入要画的条目；设了 `TOPOS_REPLAY_ENTRIES_SHOTS=<目录>`
 * 时把亮/暗两帧（全部正文展开）写进那个目录，供与切片之前的同一页逐像素对照。都不设时
 * 只断言合成条目画得出来、且正文能展开。
 */
import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_REPLAY_ENTRIES_SHOTS'];
const entriesFile = process.env['TOPOS_REPLAY_ENTRIES_FILE'];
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

describe('回放条目', () => {
  it.each(['light', 'dark'])('条目与展开后的正文都画得出来（%s）', async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 768, height: 400 } });
    try {
      page.on('pageerror', (error) => console.error(error));
      if (entriesFile !== undefined) {
        const entries: unknown = JSON.parse(await readFile(entriesFile, 'utf8'));
        await page.addInitScript((value) => {
          (window as { __TOPOS_REPLAY_ENTRIES__?: unknown }).__TOPOS_REPLAY_ENTRIES__ = value;
        }, entries);
      }
      await page.goto(`${baseUrl}test/replay-entries.html?scheme=${scheme}`, { timeout: 20_000 });
      const shot = page.locator('[data-replay-entries-shot]');
      await shot.waitFor();
      const rows = page.locator('[data-replay-entry]');
      expect(await rows.count()).toBeGreaterThan(0);
      const toggles = page.locator('[data-replay-body]');
      for (let index = 0; index < (await toggles.count()); index += 1) {
        await toggles.nth(index).click();
      }
      expect(await page.locator('[data-replay-body-text]').count()).toBe(await toggles.count());
      if (shots !== undefined) {
        // 指针移出、停掉过渡：刚点过的按钮带着悬停过渡，会让两次截图差一两个色阶。
        await page.mouse.move(0, 0);
        await page.locator(':focus').evaluateAll((nodes) => {
          for (const node of nodes) {
            (node as HTMLElement).blur();
          }
        });
        await shot.screenshot({
          animations: 'disabled',
          path: path.join(shots, `replay-entries-${scheme}.png`),
        });
      }
    } finally {
      await page.close();
    }
  });
});
