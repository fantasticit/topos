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
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});
it('技能卡片悬停不改变内容位置，两个引用入口读取相同头像', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${baseUrl}test/skill-entry-preview.html`);
    const button = page.locator('[data-skill-detail]').first();
    const content = button.locator('[data-skill-avatar]');
    const before = await content.boundingBox();
    await button.hover();
    expect(await content.boundingBox()).toEqual(before);
    const images = page.locator('[data-asset-id="minimax-docx"] [data-skill-avatar="image"] img');
    await page.waitForFunction(
      () => document.querySelectorAll('[data-skill-avatar="image"] img').length === 6,
    );
    expect(
      new Set(
        await images.evaluateAll((nodes) => nodes.map((node) => (node as HTMLImageElement).src)),
      ).size,
    ).toBe(1);
  } finally {
    await page.close();
  }
});
