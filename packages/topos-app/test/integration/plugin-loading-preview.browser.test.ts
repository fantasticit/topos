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

it.each([
  { layout: 'page', scheme: 'light', width: 1180, height: 760 },
  { layout: 'page', scheme: 'dark', width: 560, height: 650 },
  { layout: 'workspace', scheme: 'light', width: 1180, height: 760 },
])('$layout 路由界面在 $scheme 主题下填满页面，文件行不被裁切', async (caseOf) => {
  const page = await browser.newPage({ viewport: { width: caseOf.width, height: caseOf.height } });
  try {
    await page.goto(
      `${baseUrl}test/plugin-loading-preview.html?route&ready&layout=${caseOf.layout}&scheme=${caseOf.scheme}`,
    );
    const surface = page.locator(
      `[data-surface-layout="${caseOf.layout}"][data-surface-ready="true"]`,
    );
    await surface.waitFor();
    const frame = surface.locator('iframe');
    const [paneBox, surfaceBox, frameBox] = await Promise.all([
      page.locator('[data-scroll-pane="true"]').boundingBox(),
      surface.boundingBox(),
      frame.boundingBox(),
    ]);
    expect(paneBox).not.toBeNull();
    expect(surfaceBox).not.toBeNull();
    expect(frameBox).not.toBeNull();
    expect(surfaceBox!.height).toBeGreaterThan(paneBox!.height - 40);
    expect(frameBox!.height).toBeGreaterThan(paneBox!.height - 40);
    const lastFileBottom = await page
      .frameLocator('iframe[data-plugin-surface="fixture-route"]')
      .locator('[data-last-file]')
      .evaluate((element) => element.getBoundingClientRect().bottom);
    expect(lastFileBottom).toBeLessThanOrEqual(frameBox!.height);
    expect(frameBox!.y + lastFileBottom).toBeLessThanOrEqual(paneBox!.y + paneBox!.height);
  } finally {
    await page.close();
  }
});

it.each([
  { layout: 'page', height: 650 },
  { layout: 'workspace', height: 650 },
  { layout: 'page', height: 300 },
  { layout: 'workspace', height: 300 },
])('$layout 路由在 $height px 高度下加载和失败态不撑出页面', async ({ layout, height }) => {
  const page = await browser.newPage({ viewport: { width: 560, height } });
  try {
    for (const state of ['', '&error']) {
      await page.goto(`${baseUrl}test/plugin-loading-preview.html?route&layout=${layout}${state}`);
      await page
        .locator(state ? '[data-surface-state="failed"]' : '[data-surface-state="loading"]')
        .waitFor();
      const pane = page.locator('[data-scroll-pane="true"]');
      const stateBox = await page
        .locator(state ? '[data-surface-state="failed"]' : '[data-surface-state="loading"]')
        .boundingBox();
      const paneBox = await pane.boundingBox();
      expect(stateBox).not.toBeNull();
      expect(paneBox).not.toBeNull();
      expect(stateBox!.height).toBeGreaterThan(paneBox!.height - 40);
      const geometry = await pane.evaluate((element) => ({
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }));
      expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.clientHeight);
    }
  } finally {
    await page.close();
  }
});

it('深色页面加载态有可见状态，紧凑浮层不扩张', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/plugin-loading-preview.html`);
    await page.getByRole('status').waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(
      await page
        .locator('[data-surface-state="loading"] i')
        .first()
        .evaluate((element) => getComputedStyle(element).animationName),
    ).toBe('none');
    const pageShot = process.env['TOPOS_PLUGIN_LOADING_SHOTS'];
    if (pageShot !== undefined) {
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', pageShot), 'acceptance-loading-dark.png'),
      });
      await page.goto(`${baseUrl}test/plugin-loading-preview.html?scheme=light`);
      await page.getByRole('status').waitFor();
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', pageShot), 'acceptance-loading-light.png'),
      });
    }
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(`${baseUrl}test/plugin-loading-preview.html?scheme=light`);
    await page.getByRole('status').waitFor();
    const horizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(horizontalOverflow).toBe(false);
    if (pageShot !== undefined) {
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', pageShot), 'acceptance-loading-narrow.png'),
      });
    }
    await page.goto(`${baseUrl}test/plugin-loading-preview.html?layout=popover`);
    const status = page.getByRole('status');
    await status.waitFor();
    expect(await status.isVisible()).toBe(true);
    const height = await page
      .locator('[data-surface-layout="popover"]')
      .evaluate((element) => element.getBoundingClientRect().height);
    expect(height).toBeLessThanOrEqual(64);
  } finally {
    await page.close();
  }
});

it('输入框内扩展在首次上报前可见加载态，打开失败时错误态不被裁剪', async () => {
  const page = await browser.newPage({ viewport: { width: 560, height: 400 } });
  try {
    await page.goto(`${baseUrl}test/plugin-loading-preview.html?layout=composer`);
    await page.getByRole('status').waitFor();
    const band = page.locator('[data-plugin-composer-addon]');
    expect((await band.boundingBox())?.height).toBeGreaterThanOrEqual(64);
    const shots = process.env['TOPOS_PLUGIN_LOADING_SHOTS'];
    if (shots !== undefined) {
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', shots), 'acceptance-composer-loading-dark.png'),
      });
    }

    await page.goto(`${baseUrl}test/plugin-loading-preview.html?layout=composer&error`);
    const alert = page.getByRole('alert');
    await alert.waitFor();
    const retry = alert.getByRole('button');
    expect(await retry.isVisible()).toBe(true);
    const bandBox = await band.boundingBox();
    const alertBox = await alert.boundingBox();
    expect(bandBox).not.toBeNull();
    expect(alertBox).not.toBeNull();
    expect(alertBox!.y + alertBox!.height).toBeLessThanOrEqual(bandBox!.y + bandBox!.height);
    if (shots !== undefined) {
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', shots), 'acceptance-composer-error-dark.png'),
      });
    }
    await page.keyboard.press('Tab');
    expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.openAttempts === '2');
    await alert.waitFor();
    expect(await retry.evaluate((element) => document.activeElement === element)).toBe(true);
  } finally {
    await page.close();
  }
});

it('真实浏览器切走路由再返回时保留页面操作与会话，隐藏页面退出键盘导航', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/plugin-route-cache-preview.html`, {
      waitUntil: 'domcontentloaded',
    });
    const control = page.locator('[data-cached-control]');
    try {
      await control.waitFor({ state: 'visible', timeout: 5_000 });
    } catch {
      throw new Error(`界面未就绪：${(await page.locator('body').innerText()).slice(0, 1_000)}`);
    }
    await control.click();
    expect(await control.getAttribute('data-count')).toBe('1');
    expect(await page.locator('html').getAttribute('data-surface-opens')).toBe('1');
    await page.locator('[data-nav="catalog"]').click();
    await page.locator('[data-main="plugins"]').waitFor();
    expect(await control.locator('xpath=ancestor::*[@hidden]').count()).toBeGreaterThan(0);
    expect(await control.locator('xpath=ancestor::*[@inert]').count()).toBeGreaterThan(0);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('[hidden]') === null)).toBe(
      true,
    );

    await page.locator('[data-nav-route="fixture-route"]').click();
    await control.waitFor({ state: 'visible' });
    expect(await control.getAttribute('data-count')).toBe('1');
    expect(await page.locator('html').getAttribute('data-surface-mounts')).toBe('1');
    expect(await page.locator('html').getAttribute('data-surface-opens')).toBe('1');
    expect(await page.locator('html').getAttribute('data-surface-disposals')).toBeNull();
    // 命中保留时不出任何状态提示。工作栏的读屏状态区域常驻（连上时为空），不算。
    expect(await page.getByRole('status').filter({ hasText: /\S/u }).count()).toBe(0);
    await page.setViewportSize({ width: 390, height: 700 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-cached-control]').waitFor({ state: 'visible' });
    const shots = process.env['TOPOS_PLUGIN_LOADING_SHOTS'];
    if (shots !== undefined) {
      await page.screenshot({
        path: path.join(path.resolve(root, '../..', shots), 'acceptance-route-cache-narrow.png'),
      });
    }
    const title = page.getByTestId('workbar-title');
    expect(await title.isVisible()).toBe(true);
    const titleWidths = await title.evaluate((element) => ({
      content: element.scrollWidth,
      viewport: element.clientWidth,
    }));
    expect(titleWidths.content).toBeGreaterThan(titleWidths.viewport);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  } finally {
    await page.close();
  }
}, 60_000);
