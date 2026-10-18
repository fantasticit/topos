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

it('短轨迹报告后弹窗高度收敛，不留下整屏空白', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/trajectory-modal-preview.html`);
    await page.waitForFunction(() => {
      const modal = document.querySelector('.ant-modal');
      if (modal === null || !modal.getAttribute('style')?.includes('--surface-dialog-height')) {
        return false;
      }
      return modal
        .getAnimations({ subtree: true })
        .every((animation) => animation.playState === 'finished');
    });
    const modal = page.locator('.ant-modal');
    const box = await modal.boundingBox();
    expect(box?.height).toBeLessThan(400);
    const shot = process.env['TOPOS_TRAJECTORY_MODAL_SHOT'];
    if (shot !== undefined) {
      await page.screenshot({ path: shot });
    }
  } finally {
    await page.close();
  }
});
