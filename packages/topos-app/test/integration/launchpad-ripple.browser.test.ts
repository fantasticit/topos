import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const canvas = '[data-launchpad-ripple]';
let server: ViteDevServer;
let browser: Browser;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openLaunchpad(page: Page) {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${server.resolvedUrls?.local[0]}app.html?launchpad&scheme=dark`);
  await page.locator('[data-launchpad-axis]').waitFor();
}

async function moveAcrossBlankSpace(page: Page) {
  const bounds = await page.locator(canvas).boundingBox();
  if (bounds === null) {
    throw new Error('起始页绘制层缺失');
  }
  await page.mouse.move(bounds.x + 50, bounds.y + 54);
  await page.mouse.move(bounds.x + 180, bounds.y + 68, { steps: 7 });
}

function hasInk(page: Page) {
  return page.locator(canvas).evaluate((element: HTMLCanvasElement) => {
    const pixels = element.getContext('2d')?.getImageData(0, 0, element.width, element.height).data;
    return pixels?.some((value, index) => index % 4 === 3 && value > 0);
  });
}

it('起始页响应鼠标，停下后清空，切到会话时卸下绘制层', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await openLaunchpad(page);
    expect(await hasInk(page)).toBe(false);
    await moveAcrossBlankSpace(page);
    await expect.poll(() => hasInk(page)).toBe(true);
    await expect.poll(() => hasInk(page)).toBe(false);
    const composer = page.locator('[data-launchpad-axis] [contenteditable="true"]');
    await composer.click();
    await composer.fill('检查字符涟漪');
    expect(await composer.textContent()).toContain('检查字符涟漪');
    await page.locator('[data-session="s1"]').click();
    await page.locator(canvas).waitFor({ state: 'detached' });
  } finally {
    await page.close();
  }
});

it('减少动态效果在窄窗中关闭绘制，撤销设置后恢复', async () => {
  const page = await browser.newPage({
    viewport: { width: 430, height: 650 },
    reducedMotion: 'reduce',
  });
  try {
    await openLaunchpad(page);
    expect(await page.locator(canvas).count()).toBe(0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await moveAcrossBlankSpace(page);
    await expect.poll(() => hasInk(page)).toBe(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator(canvas).waitFor({ state: 'detached' });
  } finally {
    await page.close();
  }
});

it('矮窗里标题右侧的留白会产生涟漪，波纹避开输入框', async () => {
  const page = await browser.newPage({ viewport: { width: 840, height: 365 } });
  try {
    await openLaunchpad(page);
    const point = await page.locator('[data-launchpad-greeting]').evaluate((heading) => {
      const bounds = heading.getBoundingClientRect();
      return { x: bounds.right - 60, y: bounds.top + bounds.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    const paintsInsideContent = () =>
      page.locator(canvas).evaluate((element: HTMLCanvasElement, point) => {
        const { top, left } = element.getBoundingClientRect();
        const context = element.getContext('2d');
        const x = Math.round(point.x - left);
        const y = Math.round(point.y - top);
        const pixels = context?.getImageData(x - 24, y - 16, 48, 32).data;
        return pixels?.some((value, index) => index % 4 === 3 && value > 0);
      }, point);
    await expect.poll(paintsInsideContent).toBe(true);

    const paintsInsideEditor = await page.locator(canvas).evaluate((element: HTMLCanvasElement) => {
      const editor = document.querySelector('[data-composer-body]')?.getBoundingClientRect();
      if (!editor) {
        throw new Error('输入框未挂载');
      }
      const { top, left } = element.getBoundingClientRect();
      const pixels = element
        .getContext('2d')
        ?.getImageData(
          Math.ceil(editor.left - left),
          Math.ceil(editor.top - top),
          Math.floor(editor.width),
          Math.floor(editor.height),
        ).data;
      return pixels?.some((value, index) => index % 4 === 3 && value > 0);
    });
    expect(paintsInsideEditor).toBe(false);
  } finally {
    await page.close();
  }
});
