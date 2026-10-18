import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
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
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('本机程序确认弹窗展示全部路径及摘要，窄屏不裁掉操作按钮', async () => {
  const page = await browser.newPage({ viewport: { width: 760, height: 680 } });
  try {
    await page.goto(`${baseUrl}test/process-grant-preview.html`);
    await page.getByText('授权本机程序').waitFor();
    await page.waitForFunction(() => {
      const modal = document.querySelector('.ant-modal');
      if (modal === null || modal.getBoundingClientRect().width < 600) {
        return false;
      }
      const style = getComputedStyle(modal);
      return (
        style.opacity === '1' &&
        (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)')
      );
    });
    expect(await page.getByText('/usr/bin/git').count()).toBe(1);
    expect(await page.getByText('a'.repeat(64)).count()).toBe(1);
    expect(await page.getByRole('button', { name: '授权运行' }).isVisible()).toBe(true);
    const shot = process.env['TOPOS_PROCESS_GRANT_SHOT'];
    if (shot !== undefined) {
      await page.screenshot({ path: shot, fullPage: true });
    }
  } finally {
    await page.close();
  }
});

it('更窄的窗口仍固定操作区，正文在弹窗内滚动', async () => {
  const page = await browser.newPage({ viewport: { width: 420, height: 520 } });
  try {
    await page.goto(`${baseUrl}test/process-grant-preview.html`);
    await page.getByText('授权本机程序').waitFor();
    const modal = page.locator('.ant-modal');
    const box = await modal.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.x ?? -1) + (box?.width ?? 999)).toBeLessThanOrEqual(420);
    expect(await page.getByRole('button', { name: '授权运行' }).isVisible()).toBe(true);
    expect(
      await page.locator('.ant-modal-body').evaluate((body) => getComputedStyle(body).overflowY),
    ).toBe('auto');
  } finally {
    await page.close();
  }
});
