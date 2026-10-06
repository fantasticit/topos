import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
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

describe('插件页滚轮接力', () => {
  it('鼠标停在没有溢出内容的卡片内部时仍能滚动页面', async () => {
    const page = await openPage();
    try {
      const card = page.locator('[data-capability="fixture-pinned"] .ant-card-body');
      const scroll = page.locator('[data-plugin-scroll]');
      expect(await card.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
      expect(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await card.hover();
      await page.mouse.wheel(0, 350);
      await page.waitForFunction(
        () => (document.querySelector('[data-plugin-scroll]')?.scrollTop ?? 0) > 0,
      );
      expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  });

  it('长卡片还有内容时先滚动内部内容', async () => {
    const page = await openPage();
    try {
      const card = page.locator('[data-capability="plugin-1"] .ant-card-body');
      const scroll = page.locator('[data-plugin-scroll]');
      expect(await card.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await card.hover();
      await page.mouse.wheel(0, 100);
      await page.waitForFunction(
        () =>
          (document.querySelector('[data-capability="plugin-1"] .ant-card-body')?.scrollTop ?? 0) >
          0,
      );
      expect(await scroll.evaluate((el) => el.scrollTop)).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('长卡片到底后继续滚动页面', async () => {
    const page = await openPage();
    try {
      const card = page.locator('[data-capability="plugin-1"] .ant-card-body');
      const scroll = page.locator('[data-plugin-scroll]');
      expect(await card.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      await card.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await card.hover();
      // 连续滚动直到外层页面响应；浏览器可能先消耗卡片边界的亚像素余量。
      await vi.waitFor(
        async () => {
          await page.mouse.wheel(0, 350);
          expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        },
        { timeout: 3_000, interval: 100 },
      );
      expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  });
});
