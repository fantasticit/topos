import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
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
});

afterAll(async () => {
  await server?.close();
});

function alpha(color: string): number {
  return color.startsWith('rgba') ? Number(color.match(/[\d.]+/gu)?.[3]) : 1;
}

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 完整插件页在明暗和图片主题下保持内容层级', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    for (const variant of ['light', 'dark', 'wallpaper'] as const) {
      const scheme = variant === 'light' ? 'light' : 'dark';
      const wallpaper = variant === 'wallpaper' ? 'on' : 'off';
      await page.goto(
        `${baseUrl}test/plugin-route-cache-preview.html?route=plugins&scheme=${scheme}&wallpaper=${wallpaper}`,
      );
      await page.locator(`[data-main="plugins"] [data-capability-card]`).waitFor();
      await page.locator(`html[data-scheme="${scheme}"][data-bg-image="${wallpaper}"]`).waitFor();
      const colors = await page.locator('[data-capability-card]').evaluate((card) => ({
        card: getComputedStyle(card).backgroundColor,
        root: getComputedStyle(document.documentElement).backgroundImage,
        text: getComputedStyle(card).color,
      }));
      expect(alpha(colors.card)).toBe(0);
      expect(colors.text).not.toBe('rgba(0, 0, 0, 0)');
      expect(colors.root === 'none').toBe(wallpaper === 'off');
      const shots = process.env['TOPOS_GLOBAL_THEME_SHOTS'];
      if (shots !== undefined && _name === 'Chromium') {
        await page.screenshot({
          path: path.join(
            path.resolve(root, '../..', shots),
            `implementation-plugin-${variant}.png`,
          ),
        });
      }
    }
  } finally {
    await browser.close();
  }
});
