import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.setDefaultTimeout(8_000);
  await page.goto(`${baseUrl}test/plugin-card-preview.html`);
  await page.locator('[data-capability="image-understanding"]').waitFor();
  return page;
}

describe('插件模型弹窗焦点', () => {
  it('取消后把键盘焦点还给配置入口', async () => {
    const page = await openPage();
    try {
      const trigger = page.locator('[data-capability-model-config="image-understanding"]');
      await trigger.click();
      await page.locator('[data-capability-model-dialog]').waitFor();
      await page.locator('[data-capability-model-cancel]').click();
      await page.locator('[data-capability-model-dialog]').waitFor({ state: 'detached' });

      expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
    } finally {
      await page.close();
    }
  });
});

it('插件弹窗在宽窄窗口居中显示', async () => {
  for (const width of [430, 1200]) {
    const page = await openPage();
    try {
      await page.setViewportSize({ width, height: 800 });
      await page.locator('[data-capability-model-config="image-understanding"]').click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      // motion 的准备帧尚未登记动画，getAnimations() 的空数组不代表已结束。
      await page.waitForFunction(() => {
        const element = document.querySelector('[role="dialog"]');
        return (
          element !== null &&
          !/-(appear|enter|leave)/.test(element.className) &&
          getComputedStyle(element).transform === 'none'
        );
      });
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(Math.abs(box!.x + box!.width / 2 - width / 2)).toBeLessThan(2);
      expect(Math.abs(box!.y + box!.height / 2 - 400)).toBeLessThan(2);
    } finally {
      await page.close();
    }
  }
});
