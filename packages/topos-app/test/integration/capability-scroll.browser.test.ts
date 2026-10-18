import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

async function openPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.setDefaultTimeout(8_000);
  page.on('pageerror', (error) => console.error(error));
  await page.goto(`${baseUrl}test/capability-scroll.html`, { timeout: 20_000 });
  await page.locator('[data-capability="fixture-pinned"]').waitFor();
  return page;
}

describe('插件页列表滚动', () => {
  it('开关的指针命中区至少为 32px', async () => {
    const page = await openPage();
    try {
      const box = await page.locator('[data-capability-toggle-target="plugin-2"]').boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(32);
      expect(box?.height).toBeGreaterThanOrEqual(32);
    } finally {
      await page.close();
    }
  });

  it('普通列表项不接管滚动，滚轮直接移动页面', async () => {
    const page = await openPage();
    try {
      const row = page.locator('[data-capability="fixture-pinned"]');
      const scroll = page.locator('[data-plugin-scroll]');
      expect(await row.evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
      expect(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await row.hover();
      await page.mouse.wheel(0, 350);
      await page.waitForFunction(
        () => (document.querySelector('[data-plugin-scroll]')?.scrollTop ?? 0) > 0,
      );
      expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  });

  it('长列表项完整展开，鼠标停在正文上仍滚动页面', async () => {
    const page = await openPage();
    try {
      const row = page.locator('[data-capability="plugin-1"]');
      const scroll = page.locator('[data-plugin-scroll]');
      expect(await row.evaluate((el) => getComputedStyle(el).overflowY)).toBe('visible');
      expect(await row.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
      await row.hover();
      await page.mouse.wheel(0, 350);
      await page.waitForFunction(
        () => (document.querySelector('[data-plugin-scroll]')?.scrollTop ?? 0) > 0,
      );
      expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  });
});
