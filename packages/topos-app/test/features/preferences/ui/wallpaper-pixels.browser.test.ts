import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { BackgroundResource } from '@/features/preferences/model/background-resource.js';
import { backgroundResourceOf } from '@/features/preferences/model/background-resource.js';
import {
  WALLPAPER_CASES,
  wallpaperChangesPixels,
  wallpaperResources,
} from '@/../test/support/wallpaper-pixel-scenario.js';
import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer | undefined;
let browser: Browser;
let page: Page;
let resources: readonly BackgroundResource[];

beforeAll(async () => {
  let base = process.env.TOPOS_BROWSER_TEST_BASE_URL;
  if (base === undefined) {
    server = await createServer({
      root,
      configFile: false,
      cacheDir: browserTestCacheDir(import.meta.url),
      plugins: [react()],
      resolve: { alias: { ...TEST_ALIAS } },
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
    base = server.resolvedUrls?.local[0];
  }
  if (base === undefined) {
    throw new Error('浏览器夹具服务器未就绪');
  }
  const images = await Promise.all(
    ['first', 'second'].map(async (name) => {
      const bytes = await readFile(path.join(root, 'test/fixtures/wallpaper', `${name}.webp`));
      return `data:image/webp;base64,${bytes.toString('base64')}`;
    }),
  );
  resources = wallpaperResources(images).map((resource) => backgroundResourceOf([resource])!);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(new URL('test/wallpaper-pixels.html', base).href);
  await page.waitForFunction(() => typeof window.setWallpaperForTest === 'function');
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it.each(WALLPAPER_CASES)(
  '壁纸或静态封面实际贡献屏幕像素：$width / $scheme / $resource',
  async (state) => {
    expect(
      await wallpaperChangesPixels(page, { ...state, resource: resources[state.resource]! }),
    ).toBe(true);
  },
);
