import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

let server: ViteDevServer;
let browser: Browser;
let page: Page;
beforeAll(async () => {
  server = await createServer({
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/native-selection.html`);
  await page.locator('[data-monaco-preview] .view-lines').waitFor();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('普通页面和 Markdown 通过真实鼠标划选，右键保留选区', async () => {
  for (const selector of ['main > h2', 'main > p', '[data-preview-markdown] p']) {
    const target = page.locator(selector);
    await target.dblclick({ position: { x: 12, y: 10 } });
    const selection = await page.evaluate(() => window.getSelection()?.toString());
    expect(selection?.trim().length, selector).toBeGreaterThan(0);
    const prevented = await target.evaluate((element) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(false);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(selection);
  }
});

it('窗口拖动区仍然禁选', async () => {
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await page.locator('[data-tauri-drag-region]').dblclick();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
});

it('只读代码预览仍可打开编辑器复制菜单', async () => {
  await page.locator('[data-monaco-preview] .view-lines').click({ button: 'right' });
  await page.locator('.monaco-menu').waitFor();
  expect(await page.locator('.monaco-menu [role="menuitem"]').count()).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
});
