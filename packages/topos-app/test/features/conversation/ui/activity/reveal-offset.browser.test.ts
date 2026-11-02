// @vitest-environment node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
let server: ViteDevServer;
let browser: Browser;

beforeAll(async () => {
  server = await createServer({
    root: packageRoot,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('浏览器中的实例定位', () => {
  it.each([430, 900])('目标卡在 %i 宽度下进入对话视口，前卡变高后仍能重新定位', async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 500 } });
    try {
      await page.goto(`${server.resolvedUrls?.local[0]}test/reveal-offset.html`);
      await page.waitForFunction(() => Boolean(window.revealOffsetFixture));
      const heights = await page.evaluate(() => window.revealOffsetFixture.cardHeights());
      expect(new Set(heights).size).toBe(3);

      const before = [];
      for (const key of ['owner:second', 'owner:last']) {
        const position = await page.evaluate(
          (target) => window.revealOffsetFixture.navigate(target),
          key,
        );
        expect(position.outcome).toBe('card');
        expect(Math.abs(position.cardCenter - position.paneCenter)).toBeLessThan(1);
        before.push(position.scrollTop);
      }

      const newHeight = await page.evaluate(() => window.revealOffsetFixture.resizeFirst(260));
      const heightChange = newHeight - heights[0]!;
      expect(heightChange).toBeGreaterThan(0);
      for (const [index, key] of ['owner:second', 'owner:last'].entries()) {
        const position = await page.evaluate(
          (target) => window.revealOffsetFixture.navigate(target),
          key,
        );
        expect(position.outcome).toBe('card');
        expect(Math.abs(position.cardCenter - position.paneCenter)).toBeLessThan(1);
        expect(Math.abs(position.scrollTop - before[index]! - heightChange)).toBeLessThan(1);
      }
    } finally {
      await page.close();
    }
  });
});
