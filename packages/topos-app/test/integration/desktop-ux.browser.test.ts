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
it('审批边界留在内容列内，折叠标题上下留白相等', async () => {
  const p = await browser.newPage({ viewport: { width: 430, height: 650 } });
  try {
    await p.goto(`${baseUrl}test/desktop-ux-preview.html?view=request`);
    const card = await p.locator('[data-request]').boundingBox();
    const parent = await p.locator('[data-request-boundary]').boundingBox();
    expect(card!.x).toBeGreaterThanOrEqual(parent!.x);
    expect(card!.x + card!.width).toBeLessThanOrEqual(parent!.x + parent!.width);
    const head = await p.locator('[data-request-head]').boundingBox();
    expect(
      Math.abs(head!.y - card!.y - (card!.y + card!.height - head!.y - head!.height)),
    ).toBeLessThanOrEqual(1);
  } finally {
    await p.close();
  }
});
it('长命令待审批、提交及展开历史均不超出转录列', async () => {
  const p = await browser.newPage({ viewport: { width: 430, height: 850 } });
  try {
    await p.goto(`${baseUrl}test/request-ui-preview.html?view=approval&long=1`);
    const checkBounds = async () => {
      const card = await p.locator('[data-request]').boundingBox();
      const parent = await p.locator('[data-assistant-body]').boundingBox();
      expect(card!.x).toBeGreaterThanOrEqual(parent!.x);
      expect(card!.x + card!.width).toBeLessThanOrEqual(parent!.x + parent!.width);
    };
    await p.locator('[data-answer-confirm]').waitFor();
    await checkBounds();
    await p.locator('[data-answer-confirm]').click();
    await p.locator('[data-composer-answer]').waitFor({ state: 'detached' });
    await checkBounds();
    await p.locator('[data-request] [data-request-disclosure]').click();
    /*
     * 先确认它**真的展开了**再量边界——不然展开失灵时这一次量的是收起态那张卡片，
     * 而用例名写的是「展开历史均不超出转录列」。
     */
    await p.locator('[data-request] [data-request-body]').waitFor({ state: 'visible' });
    await checkBounds();
  } finally {
    await p.close();
  }
});
