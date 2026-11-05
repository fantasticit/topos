import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TITLEBAR_INSET = 28;
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    optimizeDeps: { entries: ['test/modal-titlebar.html'] },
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

async function open(
  shell: 'desktop' | 'web',
  kind: 'session' | 'plugin' | 'model',
  size: { width: number; height: number },
): Promise<Page> {
  const page = await browser.newPage({ viewport: size });
  await page.goto(`${baseUrl}test/modal-titlebar.html?shell=${shell}&kind=${kind}`);
  await page.locator('.ant-modal').waitFor();
  await page.waitForFunction(() => {
    const dialog = document.querySelector<HTMLElement>('.ant-modal');
    return (
      dialog !== null &&
      !/-(appear|enter|leave)/u.test(dialog.className) &&
      dialog.getAnimations().length === 0
    );
  });
  return page;
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box === undefined
        ? null
        : { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    };
    return {
      modal: rect('.ant-modal'),
      close: rect('.ant-modal-close'),
      title: rect('.ant-modal-title'),
      viewport: { width: innerWidth, height: innerHeight },
    };
  });
}

const SIZES = [
  { width: 1280, height: 800 },
  { width: 1000, height: 560 },
  { width: 680, height: 420 },
] as const;

describe('大弹窗与桌面标题栏安全区', () => {
  for (const kind of ['session', 'plugin'] as const) {
    for (const size of SIZES) {
      it(`桌面壳：${kind} 在 ${size.width}x${size.height} 下顶边不进标题栏、关闭按钮完整可见`, async () => {
        const page = await open('desktop', kind, size);
        const { modal, close, title, viewport } = await geometry(page);
        expect(modal?.top).toBeGreaterThanOrEqual(TITLEBAR_INSET);
        expect(modal?.bottom).toBeLessThanOrEqual(viewport.height);
        expect(close?.top).toBeGreaterThanOrEqual(TITLEBAR_INSET);
        expect(close?.bottom).toBeLessThanOrEqual(viewport.height);
        expect(close?.right).toBeLessThanOrEqual(viewport.width);
        expect(title?.top).toBeGreaterThan(modal?.top ?? Number.POSITIVE_INFINITY);
        expect(title?.left).toBeGreaterThan(modal?.left ?? Number.POSITIVE_INFINITY);
        await page.close();
      });

      it(`网页：${kind} 在 ${size.width}x${size.height} 下不多出空白，仍完整在视口内`, async () => {
        const page = await open('web', kind, size);
        const { modal, close, title, viewport } = await geometry(page);
        const rootInset = await page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--titlebar-inset').trim(),
        );
        expect(rootInset).toBe('0px');
        expect(modal?.top).toBeGreaterThanOrEqual(0);
        expect(modal?.bottom).toBeLessThanOrEqual(viewport.height);
        expect(close?.top).toBeGreaterThanOrEqual(0);
        expect(title?.top).toBeGreaterThan(modal?.top ?? Number.POSITIVE_INFINITY);
        expect(title?.left).toBeGreaterThan(modal?.left ?? Number.POSITIVE_INFINITY);
        // 无安全区：垂直居中，上下留白对称。
        const above = modal?.top ?? 0;
        const below = viewport.height - (modal?.bottom ?? 0);
        expect(Math.abs(above - below)).toBeLessThanOrEqual(1);
        await page.close();
      });
    }
  }
});

it('矮窗口中滚动模型列表时，标题与底部操作始终可见', async () => {
  const page = await open('desktop', 'model', { width: 760, height: 420 });
  try {
    await page.locator('[data-model-pick-search]').waitFor();
    const read = () =>
      page.evaluate(() => {
        const shell = document.querySelector('.ant-modal-container')!.getBoundingClientRect();
        const title = document.querySelector('.ant-modal-title')!.getBoundingClientRect();
        const button = document.querySelector('[data-model-batch-save]')!.getBoundingClientRect();
        const wizard = document.querySelector('[data-model-add-dialog]')!;
        const body = wizard.firstElementChild as HTMLElement;
        return {
          footerInside: button.bottom <= shell.bottom && button.top >= shell.top,
          buttonTop: button.top,
          titleTop: title.top,
          scrollTop: body.scrollTop,
          scrollRange: body.scrollHeight - body.clientHeight,
        };
      });
    const before = await read();
    expect(before.footerInside).toBe(true);
    expect(before.scrollRange).toBeGreaterThan(0);
    await page.locator('[data-model-add-dialog] > :first-child').evaluate((body) => {
      body.scrollTop = body.scrollHeight;
    });
    const after = await read();
    expect(after.scrollTop).toBeGreaterThan(0);
    expect(after.buttonTop).toBe(before.buttonTop);
    expect(after.titleTop).toBe(before.titleTop);
    expect(after.footerInside).toBe(true);
  } finally {
    await page.close();
  }
});
