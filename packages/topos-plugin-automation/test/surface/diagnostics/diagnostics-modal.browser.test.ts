import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';
import { createServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let server: Awaited<ReturnType<typeof createServer>>;
let browser: Awaited<ReturnType<typeof chromium.launch>>;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    resolve: {
      alias: {
        '@topos/ui': path.resolve(root, '../topos-ui/src'),
        '@': path.resolve(root, 'src'),
      },
    },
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

for (const width of [900, 560]) {
  it(`${width}px 下外层设置弹窗不会挡住导出选择与关闭`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 620 } });
    page.on('pageerror', (error) => console.error('fixture page error:', error.message));
    await page.goto(`${baseUrl}test/diagnostics-modal.html`, { waitUntil: 'domcontentloaded' });
    await page.locator('.ant-modal-wrap').filter({ hasText: '设置' }).waitFor();
    const close = page.locator('[data-diagnostics-picker] button[aria-label="关闭"]');
    await close.click({ timeout: 3_000 });
    await expect
      .poll(() => page.locator('[data-picker-closed]').getAttribute('data-picker-closed'))
      .toBe('true');
    await page.close();
  });
}

it('导出选择弹窗支持 Esc 返回诊断页', async () => {
  const page = await browser.newPage({ viewport: { width: 560, height: 620 } });
  page.on('pageerror', (error) => console.error('fixture page error:', error.message));
  await page.goto(`${baseUrl}test/diagnostics-modal.html`, { waitUntil: 'domcontentloaded' });
  await page.locator('.ant-modal-wrap').filter({ hasText: '设置' }).waitFor();
  await page.keyboard.press('Escape');
  await expect
    .poll(() => page.locator('[data-picker-closed]').getAttribute('data-picker-closed'))
    .toBe('true');
  await page.close();
});
