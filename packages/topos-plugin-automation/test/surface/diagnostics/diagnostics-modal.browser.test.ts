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
    configFile: path.resolve(root, 'vitest.browser.config.ts'),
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
    const scheme = width === 560 ? 'dark' : 'light';
    await page.goto(`${baseUrl}test/diagnostics-modal.html?scheme=${scheme}`, {
      waitUntil: 'domcontentloaded',
    });
    await page.locator('.ant-modal-wrap').filter({ hasText: '设置' }).waitFor();
    await page.locator('[data-diagnostics-export]').click();
    await page.locator('[data-diagnostics-picker]').waitFor();
    expect(await page.locator('iframe').count()).toBe(0);
    await expect
      .poll(() =>
        page
          .locator('.ant-modal-root')
          .last()
          .locator('.ant-modal')
          .evaluate((element) => getComputedStyle(element).opacity),
      )
      .toBe('1');
    expect(
      await page.locator('[data-diagnostics-picker] h3').evaluate((title) => {
        const bounds = title.getBoundingClientRect();
        const top = document.elementFromPoint(
          bounds.left + bounds.width / 2,
          bounds.top + bounds.height / 2,
        );
        return title.contains(top);
      }),
    ).toBe(true);
    const close = page.locator('[data-diagnostics-picker] button[aria-label="关闭"]');
    await close.click({ timeout: 3_000 });
    await expect.poll(() => page.locator('[data-diagnostics-picker]').count()).toBe(0);
    await page.close();
  });
}

it('导出选择弹窗支持 Esc 返回诊断页', async () => {
  const page = await browser.newPage({ viewport: { width: 560, height: 620 } });
  page.on('pageerror', (error) => console.error('fixture page error:', error.message));
  await page.goto(`${baseUrl}test/diagnostics-modal.html`, { waitUntil: 'domcontentloaded' });
  await page.locator('.ant-modal-wrap').filter({ hasText: '设置' }).waitFor();
  await page.locator('[data-diagnostics-export]').click();
  await page.locator('[data-diagnostics-picker]').waitFor();
  await page.locator('[data-diagnostics-picker] button[aria-label="关闭"]').focus();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.locator('[data-diagnostics-picker]').count()).toBe(0);
  expect(await page.locator('.ant-modal-wrap').filter({ hasText: '设置' }).isVisible()).toBe(true);
  await page.close();
});
