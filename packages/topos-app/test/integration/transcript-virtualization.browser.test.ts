import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

it('长对话只挂载视口附近轮次，并可跳到未挂载锚点', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    const pane = page.locator('[data-scroll-pane]');
    await pane.waitFor();
    await expect.poll(() => page.locator('article[data-role]').count()).toBeGreaterThan(0);
    expect(await page.locator('[data-outline-anchor]').count()).toBe(240);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);
    await page.getByText(/第 120 个回答/).waitFor({ state: 'visible' });
    expect(await pane.evaluate((node) => node.scrollHeight > node.clientHeight * 5)).toBe(true);
    await expect
      .poll(() =>
        pane.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop)),
      )
      .toBeLessThan(3);

    await page.getByRole('button', { name: /用户消息：第 61 个问题/ }).click();
    const target = page.locator('article[data-outline-target="user-60"]');
    await target.waitFor({ state: 'visible' });
    await expect
      .poll(async () => {
        const paneBox = await pane.evaluate((node) => node.getBoundingClientRect());
        const targetBox = await target.evaluate((node) => node.getBoundingClientRect());
        return Math.abs(targetBox.top + targetBox.height / 2 - (paneBox.top + paneBox.height / 2));
      })
      .toBeLessThan(3);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);

    await pane.evaluate((node) => {
      node.scrollTop = node.scrollHeight / 2;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => page.locator('article[data-role]').count()).toBeGreaterThan(0);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);
  } finally {
    await page.close();
  }
});

it('从中部跳回首轮时停止在列表上边界，不会反复重渲染成空白', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    const pane = page.locator('[data-scroll-pane]');
    await pane.waitFor();
    await page.locator('[data-outline-anchor="answer-60"]').click();
    await page.locator('article[data-outline-target="answer-60"]').waitFor({ state: 'visible' });

    await page.locator('[data-outline-anchor="user-0"]').evaluate((node) => {
      (node as HTMLElement).click();
    });
    const first = page.locator('article[data-outline-target="user-0"]');
    await first.waitFor({ state: 'visible' });
    expect(await page.locator('article[data-role]').count()).toBeGreaterThan(0);
    const [paneBox, firstBox] = await Promise.all([
      pane.evaluate((node) => node.getBoundingClientRect()),
      first.evaluate((node) => node.getBoundingClientRect()),
    ]);
    expect(firstBox.top).toBeGreaterThanOrEqual(paneBox.top);
    expect(firstBox.bottom).toBeLessThanOrEqual(paneBox.bottom);

    await page.locator('[data-outline-anchor="user-0"]').evaluate((node) => {
      (node as HTMLElement).click();
    });
    await pane.evaluate((node) => {
      node.scrollTop = 400;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);
  } finally {
    await page.close();
  }
}, 7_000);
