import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_SLASH_CANDIDATE_SHOTS'];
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

describe('斜杠候选在浏览器中', () => {
  it.each([
    ['light', 760],
    ['dark', 760],
    ['light', 380],
    ['dark', 380],
  ] as const)('%s 主题、%i 宽度的候选保持顺序与图标尺寸', async (scheme, width) => {
    const page = await browser.newPage({ viewport: { width, height: 460 } });
    try {
      await page.goto(`${baseUrl}test/slash-candidates.html?scheme=${scheme}`);
      await page.locator('[data-asset-id="alpha"] img').waitFor();
      const rows = page.locator('[data-slash-menu] [data-asset-id]');
      expect(
        await rows.evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('data-asset-id')),
        ),
      ).toEqual(['alpha', 'beta', 'action']);
      expect(
        await page
          .locator('[data-asset-id="alpha"] img')
          .evaluate((element) => (element as HTMLImageElement).naturalWidth > 0),
      ).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      if (shots !== undefined) {
        await page.locator('[data-candidate-shot]').screenshot({
          path: path.join(shots, `slash-candidates-${scheme}-${String(width)}.png`),
        });
      }
    } finally {
      await page.close();
    }
  });
});
