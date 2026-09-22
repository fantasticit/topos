import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

it('主题列表滚动时仅保留视口附近的壁纸样式', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/theme-preview-visibility.html`);
    await page.locator('[data-skin-preview="user-79"]').waitFor();
    await page.waitForFunction(() => {
      const first = document.querySelector<HTMLElement>('[data-skin-preview="user-0"]');
      return first?.style.backgroundImage !== '';
    });
    const lightBackground = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--background'),
    );
    const initial = await page
      .locator('[data-skin-preview]')
      .evaluateAll(
        (nodes) =>
          nodes.filter((node) => (node as HTMLElement).style.backgroundImage !== '').length,
      );
    expect(initial).toBeGreaterThan(0);
    expect(initial).toBeLessThan(80);

    await page.locator('[data-skin-preview="user-79"]').scrollIntoViewIfNeeded();
    await page.waitForFunction(
      () => {
        const first = document.querySelector<HTMLElement>('[data-skin-preview="user-0"]');
        const last = document.querySelector<HTMLElement>('[data-skin-preview="user-79"]');
        return first?.style.backgroundImage === '' && last?.style.backgroundImage !== '';
      },
      { timeout: 4_000 },
    );
    const compact = await browser.newPage({
      viewport: { width: 640, height: 700 },
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    });
    await compact.goto(`${server.resolvedUrls?.local[0] ?? ''}test/theme-preview-visibility.html`);
    await compact.waitForFunction(() => document.documentElement.dataset.scheme === 'dark');
    expect(
      await compact.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--background'),
      ),
    ).not.toBe(lightBackground);
    const last = compact.locator('[data-skin-preview="user-79"]');
    await last.scrollIntoViewIfNeeded();
    await compact.waitForFunction(() => {
      const node = document.querySelector<HTMLElement>('[data-skin-preview="user-79"]');
      return node?.style.backgroundImage !== '';
    });
    expect(await compact.getByText(`主题 ${'很长的名称'.repeat(24)}`).isVisible()).toBe(true);
    await compact.close();
    await page.close();
  } finally {
    await browser.close();
    await server.close();
  }
}, 180_000);
