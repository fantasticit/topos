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

async function waitForDialogSettled(page: Page): Promise<void> {
  // motion 的准备帧尚未登记动画，getAnimations() 的空数组不代表已结束。
  await page.waitForFunction(() => {
    const element = document.querySelector('[role="dialog"]');
    return (
      element !== null &&
      !/-(appear|enter|leave)/.test(element.className) &&
      getComputedStyle(element).transform === 'none'
    );
  });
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

  it('长内容的滚动条落在弹窗右沿，不与关闭按钮共用一条线', async () => {
    const page = await openPage();
    try {
      await page.locator('[data-capability-model-config="image-understanding"]').click();
      await waitForDialogSettled(page);
      const body = page.locator('.ant-modal-body');
      await body.evaluate((element) => {
        const filler = document.createElement('div');
        filler.style.height = '1200px';
        element.append(filler);
      });
      const geometry = await page.locator('.ant-modal-container').evaluate((container) => {
        const body = container.querySelector<HTMLElement>('.ant-modal-body');
        const close = container.querySelector<HTMLElement>('.ant-modal-close');
        if (!body || !close) {
          throw new Error('弹窗骨架不完整');
        }
        const containerBox = container.getBoundingClientRect();
        const bodyBox = body.getBoundingClientRect();
        const closeBox = close.getBoundingClientRect();
        return {
          edgeGap: Math.abs(containerBox.right - bodyBox.right),
          closeGap: bodyBox.right - closeBox.right,
          contentInset: Number.parseFloat(getComputedStyle(body).paddingInlineEnd),
          scrolls: body.scrollHeight > body.clientHeight,
        };
      });

      expect(geometry.scrolls).toBe(true);
      expect(geometry.edgeGap).toBeLessThan(1);
      expect(geometry.closeGap).toBeGreaterThanOrEqual(12);
      expect(geometry.contentInset).toBeGreaterThanOrEqual(16);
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
      await waitForDialogSettled(page);
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(Math.abs(box!.x + box!.width / 2 - width / 2)).toBeLessThan(2);
      expect(Math.abs(box!.y + box!.height / 2 - 400)).toBeLessThan(2);
    } finally {
      await page.close();
    }
  }
});
