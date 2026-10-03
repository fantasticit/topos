import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

it('主题列表只为视口附近的卡片挂载完整壁纸', async () => {
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/theme-preview-visibility.html`);
    const last = page.locator('[data-theme-preview="user-79"]');
    await last.waitFor();
    await page.waitForFunction(() => {
      const first = document.querySelector<HTMLElement>('[data-theme-preview="user-0"]');
      return first?.style.backgroundImage !== '';
    });
    const initial = await page
      .locator('[data-theme-preview]')
      .evaluateAll(
        (nodes) =>
          nodes.filter((node) => (node as HTMLElement).style.backgroundImage !== '').length,
      );
    expect(initial).toBeGreaterThan(0);
    expect(initial).toBeLessThan(80);

    await last.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const first = document.querySelector<HTMLElement>('[data-theme-preview="user-0"]');
      const final = document.querySelector<HTMLElement>('[data-theme-preview="user-79"]');
      return first?.style.backgroundImage === '' && final?.style.backgroundImage !== '';
    });
    expect(await page.getByText(`主题 ${'很长的名称'.repeat(24)}`).isVisible()).toBe(true);
  } finally {
    await browser.close();
    await server.close();
  }
}, 60_000);
