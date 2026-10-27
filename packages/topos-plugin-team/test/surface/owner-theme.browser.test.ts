import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const packages = path.resolve(root, '..');
let server: ViteDevServer;
let browser: Awaited<ReturnType<typeof chromium.launch>>;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: {
      alias: {
        '@topos/ui': path.join(packages, 'topos-ui/src'),
        '@': path.join(root, 'src'),
      },
    },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('图片主题下智能体卡片透出背景，详情浮层保持实色并跟随明暗切换', async () => {
  const page = await browser.newPage({ viewport: { width: 900, height: 650 } });
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/surface/owner-theme.html`);
  const card = page.locator('[data-summon-card="writer"]');
  await card.waitFor();
  expect(await card.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)',
  );
  await card.click();
  const modal = page.locator('.ant-modal-container');
  await modal.waitFor();
  const darkBackground = await modal.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  expect(darkBackground).not.toBe('rgba(0, 0, 0, 0)');
  const shots = process.env['TOPOS_THEME_SURFACE_SHOTS'];
  if (shots !== undefined) {
    await expect
      .poll(async () =>
        page.locator('.ant-modal-wrap').evaluate((element) => getComputedStyle(element).opacity),
      )
      .toBe('1');
    await page.screenshot({ path: path.join(shots, 'implementation-agent-wallpaper.png') });
  }
  await page.evaluate(() => {
    document.documentElement.dataset['scheme'] = 'light';
  });
  await expect
    .poll(async () => modal.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe(darkBackground);
  await page.close();
});
