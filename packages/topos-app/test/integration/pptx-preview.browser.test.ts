import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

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
    logLevel: 'error',
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it.each(['light', 'dark'] as const)(
  '真实 SDK 在 %s 模式完成 PPTX 导入并画出页面',
  async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.goto(`${baseUrl}test/pptx-preview.html?scheme=${scheme}`);
      await page.locator('[data-preview-pptx-state="ready"]').waitFor({ timeout: 60_000 });
      expect(await page.locator('[data-testid="slide-canvas-wrap"]').count()).toBe(1);
      expect(await page.locator('[data-preview-pptx-mount="true"] canvas').count()).toBeGreaterThan(
        0,
      );
      expect(pageErrors).toEqual([]);
      if (process.env.TOPOS_CAPTURE_PPTX === '1') {
        await page.screenshot({
          path: path.resolve(
            root,
            `../../openspec/changes/topos-pptx-preview/assets/pptx-preview-qa-${scheme}.png`,
          ),
          fullPage: true,
        });
      }
    } finally {
      await page.close();
    }
  },
  90_000,
);
