import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('宽窄窗口中目录始终在预览左侧，选文件后两列同时可见', async () => {
  for (const width of [700, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.goto(`${baseUrl}gallery/workspace-file-browser-preview.html`);
      const tree = page.getByRole('region', { name: '工作区目录' });
      const preview = page.getByRole('region', { name: '文件预览' });
      await tree.getByRole('treeitem', { name: 'src' }).click();
      await tree.getByRole('treeitem', { name: 'App.tsx' }).click();
      await page.locator('[data-preview-overlay]').waitFor();

      const treeBox = await tree.boundingBox();
      const previewBox = await preview.boundingBox();
      expect(treeBox).not.toBeNull();
      expect(previewBox).not.toBeNull();
      expect(treeBox!.x + treeBox!.width).toBeLessThanOrEqual(previewBox!.x + 1);
      expect(Math.abs(treeBox!.y - previewBox!.y)).toBeLessThan(1);
      expect(treeBox!.height).toBeGreaterThan(0);
      expect(previewBox!.width).toBeGreaterThan(0);

      await page.getByRole('button', { name: '关闭预览' }).click();
      expect(await tree.isVisible()).toBe(true);
      expect(await preview.isVisible()).toBe(true);
    } finally {
      await page.close();
    }
  }
});
