/**
 * 转录文件块在真浏览器里的前后对照（硬切 C3b）。
 *
 * 设了 `TOPOS_FILE_SHELF_SHOTS=<目录>` 时把亮/暗 × 宽/窄与「展开改前改后」各写一张图，
 * 供与切片之前的同一页逐像素对照。不设时只断言文件块的结构：两轮各一处文件区、
 * 被取代的旧版不出现、超过上限的出折叠行、展开修改过的文件停在差异档。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_FILE_SHELF_SHOTS'];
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

async function open(scheme: string, width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 2400 } });
  page.on('pageerror', (error) => console.error(error));
  await page.goto(`${baseUrl}test/file-shelf.html?scheme=${scheme}`, { timeout: 20_000 });
  await page.locator('[data-turn-session-files]').nth(1).waitFor();
  // 缩略图是异步取回的：等每一格都落定再截图，而不是睡一段时间。
  await page.waitForFunction(
    () => document.querySelectorAll('[data-image-tile] img').length >= 2,
    undefined,
    { timeout: 20_000 },
  );
  // 头像等图片解码完成、动效走完再截图：判据是状态本身，不是一段固定时长。
  await page.waitForFunction(
    () =>
      [...document.images].every((image) => image.complete) &&
      document.getAnimations().every((animation) => animation.playState !== 'running'),
    undefined,
    { timeout: 20_000 },
  );
  await page.evaluate(async () => document.fonts.ready);
  return page;
}

describe('转录文件块', () => {
  it.each([
    ['light', 1100],
    ['dark', 1100],
    ['light', 620],
    ['dark', 620],
  ])('文件块的结构与对照图（%s，%d）', async (scheme, width) => {
    const page = await open(scheme, width);
    try {
      const shelves = page.locator('[data-turn-session-files]');
      expect(await shelves.count()).toBe(2);
      expect(await shelves.nth(0).getAttribute('data-turn-session-file-count')).toBe('5');
      expect(await page.locator('[data-inline-file="v1"]').count()).toBe(0);
      expect(await page.locator('[data-session-file-overflow]').count()).toBe(1);
      if (shots !== undefined) {
        await page.locator('[data-file-shelf-shot]').screenshot({
          path: path.join(shots, `file-shelf-${scheme}-${String(width)}.png`),
          // 品牌头像的缩放解码在两次运行间偶有一像素级抖动，与文件块无关，遮掉。
          mask: [page.locator('[data-brand-avatar]')],
        });
      }
    } finally {
      await page.close();
    }
  });

  it.each(['light', 'dark'])('展开修改过的文件停在差异档（%s）', async (scheme) => {
    const page = await open(scheme, 1100);
    try {
      const card = page.locator('[data-inline-file="v2"]');
      await card.locator('button').first().click();
      await page.locator('[data-inline-file="v2"][data-inline-file-state="expanded"]').waitFor();
      await page.locator('[data-inline-file="v2"] [data-diff-view]').waitFor();
      if (shots !== undefined) {
        await card.screenshot({ path: path.join(shots, `file-shelf-diff-${scheme}.png`) });
      }
    } finally {
      await page.close();
    }
  });
});
