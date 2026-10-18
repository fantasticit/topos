import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

/** jsdom 不计算 CSS 层叠；亮暗资产是否真的互斥必须交给真实浏览器。 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let page: Page;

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
  browser = await chromium.launch();
  page = await browser.newPage();
  const baseUrl = server.resolvedUrls?.local[0] ?? '';
  await page.goto(`${baseUrl}test/brand-theme-visibility-preview.html`);
  await page.locator('[data-brand-surface="product-avatar-transcript"] img').first().waitFor();
});

afterAll(async () => {
  await page?.close();
  await browser?.close();
  await server?.close();
});

type Theme = 'light' | 'dark';

async function visibleThemes(surface: string): Promise<readonly Theme[]> {
  return page
    .locator(
      `[data-brand-surface="${surface}"] img[data-brand-theme],
    [data-brand-surface="${surface}"] img[data-product-avatar-theme]`,
    )
    .evaluateAll((images) =>
      images.flatMap((image) => {
        const style = getComputedStyle(image);
        const visible =
          style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;
        const theme =
          image.getAttribute('data-brand-theme') ?? image.getAttribute('data-product-avatar-theme');
        return visible && (theme === 'light' || theme === 'dark') ? [theme] : [];
      }),
    );
}

async function expectTheme(theme: Theme) {
  await page.evaluate(
    (value) => document.documentElement.setAttribute('data-scheme', value),
    theme,
  );
  await expect.poll(() => visibleThemes('lockup')).toEqual([theme]);
  await expect.poll(() => visibleThemes('product-avatar-recipient')).toEqual([theme]);
  await expect.poll(() => visibleThemes('product-avatar-transcript')).toEqual([theme]);
}

describe('品牌资产随主题互斥显示', () => {
  it('亮色只显示三处亮色资产', async () => {
    await expectTheme('light');
  });

  it('暗色只显示三处暗色资产', async () => {
    await expectTheme('dark');
  });
});
