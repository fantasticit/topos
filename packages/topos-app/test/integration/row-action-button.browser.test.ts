import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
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

/** 行末次要按钮的几何：高度、图标与文字的间距、字号相对同行名称。 */
async function measure(scheme: 'light' | 'dark') {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.setDefaultTimeout(8_000);
  try {
    await page.goto(`${baseUrl}test/plugin-card-preview.html?scheme=${scheme}`);
    await page.locator('[data-row-action]').first().waitFor();
    return await page.evaluate(() => {
      const buttons = [...document.querySelectorAll<HTMLElement>('[data-row-action]')];
      return buttons.map((button) => {
        const icon = button.querySelector('.ant-btn-icon')?.getBoundingClientRect();
        const label = button.querySelector('span:not(.ant-btn-icon)')?.getBoundingClientRect();
        const row = button.closest('[data-capability-card]');
        const name = row?.querySelector<HTMLElement>('[class*="name"]');
        return {
          isAntd: button.classList.contains('ant-btn'),
          height: button.getBoundingClientRect().height,
          gap: icon !== undefined && label !== undefined ? label.left - icon.right : -1,
          fontSize: parseFloat(getComputedStyle(button).fontSize),
          nameFontSize:
            name === null || name === undefined ? 0 : parseFloat(getComputedStyle(name).fontSize),
        };
      });
    });
  } finally {
    await page.close();
  }
}

describe('列表行末次要按钮', () => {
  for (const scheme of ['light', 'dark'] as const) {
    it(`${scheme}：标准按钮、图标与文字有间距、高度一致、字号不超过同行名称`, async () => {
      const rows = await measure(scheme);
      expect(rows.length).toBeGreaterThan(1);
      const heights = new Set(rows.map((row) => row.height));
      expect(heights.size).toBe(1);
      for (const row of rows) {
        expect(row.isAntd).toBe(true);
        expect(row.gap).toBeGreaterThanOrEqual(6);
        expect(row.height).toBeGreaterThanOrEqual(32);
        expect(row.fontSize).toBeLessThanOrEqual(row.nameFontSize);
      }
    });
  }
});
