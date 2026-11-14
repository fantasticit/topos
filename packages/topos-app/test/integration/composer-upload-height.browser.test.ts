import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_UPLOAD_HEIGHT_SHOTS'];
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

describe('附件上传期间输入框高度', () => {
  it.each([
    ['light', 430, 'no-preference'],
    ['dark', 430, 'no-preference'],
    ['light', 1000, 'no-preference'],
    ['dark', 430, 'reduce'],
  ] as const)(
    '%s、%ipx、%s：上传中保持高度，成功后增加卡片高度，移除后恢复',
    async (scheme, width, reducedMotion) => {
      const page = await browser.newPage({ viewport: { width, height: 550 }, reducedMotion });
      const shotPrefix = `${scheme}-${String(width)}-${reducedMotion}`;
      try {
        await page.goto(`${baseUrl}test/composer-upload-height.html?scheme=${scheme}`);
        const composer = page.locator('[data-composer="true"]');
        await composer.waitFor();
        const before = await composer.boundingBox();
        if (shots !== undefined) {
          await composer.screenshot({
            path: path.join(shots, `${shotPrefix}-before.png`),
          });
        }
        await page
          .locator('[data-composer-attach-input]')
          .last()
          .setInputFiles({
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('sample'),
          });
        const upload = page.locator('[data-attachment-uploading]');
        await upload.waitFor();
        expect(await upload.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
        expect(await upload.getByRole('status').count()).toBe(1);
        const during = await composer.boundingBox();
        expect(during?.height).toBe(before?.height);
        expect(during?.y).toBe(before?.y);
        expect(await page.locator('[data-composer-attach]').last().getAttribute('aria-busy')).toBe(
          'true',
        );
        if (shots !== undefined) {
          await page.screenshot({
            path: path.join(shots, `${shotPrefix}-during.png`),
          });
        }

        await page.evaluate(() =>
          (window as Window & { __finishUpload?: () => void }).__finishUpload?.(),
        );
        await page.locator('[data-attachment-card="uploads/report.pdf"]').waitFor();
        await page.locator('[data-attachment-uploading]').waitFor({ state: 'detached' });
        const after = await composer.boundingBox();
        expect(after?.height).toBeGreaterThan(before?.height ?? 0);
        expect(await page.locator('[data-composer-attach]').last().getAttribute('aria-busy')).toBe(
          'false',
        );
        if (shots !== undefined) {
          await composer.screenshot({
            path: path.join(shots, `${shotPrefix}-after.png`),
          });
        }
        await page.locator('[data-attachment-remove]').click();
        const removed = await composer.boundingBox();
        expect(removed?.height).toBe(before?.height);
        expect(removed?.y).toBe(before?.y);
      } finally {
        await page.close();
      }
    },
  );
});
