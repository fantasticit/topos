import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, it } from 'vitest';

import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    resolve: {
      alias: {
        '@topos/plugin-ui-api': path.resolve(root, '../topos-plugin-ui-api/src/index.ts'),
        '@': path.join(root, 'src'),
      },
    },
    server: { host: '127.0.0.1', port: 0, cors: true },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
});

afterAll(async () => {
  await server?.close();
});

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)(
  '%s 隔离 iframe 在首次连接、插件迟到绘制和宿主运行中切换时同步外观',
  async (_name, engine) => {
    const browser = await engine.launch();
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    try {
      await page.goto(`${baseUrl}test/plugin-appearance-preview.html`);
      const frame = page.frameLocator('[data-plugin-surface="fixture-appearance"]');
      try {
        await frame
          .locator('html[data-late-paint="done"][data-scheme="dark"][data-bg-image="on"]')
          .waitFor({ timeout: 5_000 });
        await page.locator('[data-surface-ready="true"]').waitFor();
      } catch {
        throw new Error(
          JSON.stringify({
            body: (await page.locator('body').innerText()).slice(0, 600),
            errors,
            frames: await Promise.all(
              page.frames().map(async (one) => ({
                url: one.url(),
                root: await one
                  .locator('html')
                  .evaluate((root) => ({
                    scheme: (root as HTMLElement).dataset['scheme'],
                    backgroundImage: (root as HTMLElement).dataset['bgImage'],
                    latePaint: (root as HTMLElement).dataset['latePaint'],
                  }))
                  .catch(() => 'unavailable'),
              })),
            ),
          }),
        );
      }
      await page.evaluate(() => {
        document.documentElement.dataset['scheme'] = 'light';
        document.documentElement.dataset['bgImage'] = 'off';
      });
      await frame.locator('html[data-scheme="light"][data-bg-image="off"]').waitFor();
      await page.evaluate(() => {
        document.documentElement.dataset['scheme'] = 'dark';
        document.documentElement.dataset['bgImage'] = 'on';
      });
      await frame.locator('html[data-scheme="dark"][data-bg-image="on"]').waitFor();
    } finally {
      await page.close();
      await browser.close();
    }
  },
);
