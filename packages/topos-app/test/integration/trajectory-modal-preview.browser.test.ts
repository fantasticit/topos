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

it('嵌入式界面填满高弹窗，外框不滚动且左右内容独立滚动', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/trajectory-modal-preview.html?embedded`);
    await page.locator('[data-scroll-column="right"]').waitFor();
    await page.waitForFunction(() => {
      const modal = document.querySelector('.ant-modal');
      return (
        modal?.getAttribute('style')?.includes('--surface-dialog-height: 820px') === true &&
        modal
          .getAnimations({ subtree: true })
          .every((animation) => animation.playState === 'finished')
      );
    });
    const geometry = await page.evaluate(() => {
      const modal = document.querySelector<HTMLElement>('.ant-modal');
      const body = document.querySelector<HTMLElement>('.ant-modal-body');
      const host = document.querySelector<HTMLElement>('[data-plugin-surface]');
      const root = document.querySelector<HTMLElement>('[data-plugin-surface-root]');
      const left = document.querySelector<HTMLElement>('[data-scroll-column="left"]');
      const right = document.querySelector<HTMLElement>('[data-scroll-column="right"]');
      if (!modal || !body || !host || !root || !left || !right) {
        throw new Error('嵌入式弹窗未完整挂载');
      }
      const before = right.scrollTop;
      left.scrollTop = 500;
      const rightStayed = right.scrollTop === before;
      right.scrollTop = 500;
      return {
        modalHeight: modal.getBoundingClientRect().height,
        bodyHeight: body.getBoundingClientRect().height,
        bodyOverflow: body.scrollHeight - body.clientHeight,
        hostHeight: host.getBoundingClientRect().height,
        rootHeight: root.getBoundingClientRect().height,
        leftScrollable: left.scrollHeight - left.clientHeight,
        rightScrollable: right.scrollHeight - right.clientHeight,
        leftScrolled: left.scrollTop,
        rightScrolled: right.scrollTop,
        rightStayed,
        leftStayed: left.scrollTop === 500,
      };
    });
    expect(geometry.modalHeight).toBeGreaterThan(600);
    expect(geometry.bodyOverflow).toBe(0);
    expect(Math.abs(geometry.hostHeight - geometry.bodyHeight)).toBeLessThan(1);
    expect(Math.abs(geometry.hostHeight - geometry.rootHeight)).toBeLessThan(1);
    expect(geometry.leftScrollable).toBeGreaterThan(0);
    expect(geometry.rightScrollable).toBeGreaterThan(0);
    expect(geometry.rightStayed).toBe(true);
    expect(geometry.leftStayed).toBe(true);
    expect(geometry.leftScrolled).toBeGreaterThan(0);
    expect(geometry.rightScrolled).toBeGreaterThan(0);
  } finally {
    await page.close();
  }
});

it('较矮窗口仍留安全边距，嵌入内容在弹窗内滚动', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 500 } });
  try {
    await page.goto(`${baseUrl}test/trajectory-modal-preview.html?embedded`);
    await page.locator('[data-scroll-column="right"]').waitFor();
    await page.waitForFunction(() =>
      document.querySelector('.ant-modal')?.getAttribute('style')?.includes('820px'),
    );
    const geometry = await page.evaluate(() => {
      const modal = document.querySelector<HTMLElement>('.ant-modal');
      const body = document.querySelector<HTMLElement>('.ant-modal-body');
      const left = document.querySelector<HTMLElement>('[data-scroll-column="left"]');
      if (!modal || !body || !left) {
        throw new Error('嵌入式弹窗未完整挂载');
      }
      return {
        top: modal.getBoundingClientRect().top,
        bottom: modal.getBoundingClientRect().bottom,
        bodyOverflow: body.scrollHeight - body.clientHeight,
        leftOverflow: left.scrollHeight - left.clientHeight,
      };
    });
    expect(geometry.top).toBeGreaterThanOrEqual(16);
    expect(geometry.bottom).toBeLessThanOrEqual(484);
    expect(geometry.bodyOverflow).toBe(0);
    expect(geometry.leftOverflow).toBeGreaterThan(0);
  } finally {
    await page.close();
  }
});
