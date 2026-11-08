/**
 * 输入框工具条浮层扩展在真浏览器里的实现验收（design §23.11，S-APP-09）。
 *
 * 缺省用一张只说平台握手协议的合成界面；做实现验收时以
 * `TOPOS_COMPOSER_POPOVER_QUERY='surface=…&surfaceId=…&title=…&icon=…'` 传入真实 owner 的界面
 * 产物，以 `TOPOS_COMPOSER_POPOVER_CONTROL=<json 文件>` 注入 control 结果。设了
 * `TOPOS_COMPOSER_POPOVER_SHOTS=<目录>` 时写出关着 / 点开 × 亮 / 暗 × 宽 / 窄的截图。
 */
import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_COMPOSER_POPOVER_SHOTS'];
const extraQuery = process.env['TOPOS_COMPOSER_POPOVER_QUERY'] ?? '';
const controlFile = process.env['TOPOS_COMPOSER_POPOVER_CONTROL'];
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
    // 插件界面跑在 sandbox iframe 里（不透明来源），取资源要放开跨源。
    server: { host: '127.0.0.1', port: 0, fs: { strict: false }, cors: { origin: '*' } },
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

const CASES = [
  ['light', 720],
  ['dark', 720],
  ['light', 390],
  ['dark', 390],
] as const;

describe('输入框工具条浮层', () => {
  it.each(CASES)('触发钮随上报画圆环，点开后正文在平台浮层里（%s，%i）', async (scheme, width) => {
    const page = await browser.newPage({ viewport: { width, height: 480 } });
    try {
      page.on('pageerror', (error) => console.error(error));
      if (controlFile !== undefined) {
        const control: unknown = JSON.parse(await readFile(controlFile, 'utf8'));
        await page.addInitScript((value) => {
          (window as { __TOPOS_CONTROL__?: unknown }).__TOPOS_CONTROL__ = value;
        }, control);
      }
      const query = `scheme=${scheme}${extraQuery === '' ? '' : `&${extraQuery}`}`;
      await page.goto(`${baseUrl}test/composer-popover.html?${query}`, { timeout: 20_000 });
      const trigger = page.locator('[data-composer-addon-trigger]');
      await trigger.locator('[data-addon-progress]').waitFor({ timeout: 20_000 });
      const shot = page.locator('[data-composer-popover-shot]');
      if (shots !== undefined) {
        await page.mouse.move(0, 0);
        await shot.screenshot({
          animations: 'disabled',
          path: path.join(shots, `composer-popover-closed-${scheme}-${String(width)}.png`),
        });
      }
      await trigger.click();
      await page.locator('[data-composer-popover]').waitFor({ state: 'visible' });
      expect(await trigger.getAttribute('aria-expanded')).toBe('true');
      const body = page.locator('[data-composer-popover] > div');
      const documentRoot = body.frameLocator('iframe').locator('html');
      await expect
        .poll(async () => {
          const allocated = await body.evaluate((element) => element.clientHeight);
          const viewport = await documentRoot.evaluate((root) => root.clientHeight);
          return viewport - allocated;
        })
        .toBe(0);
      await expect
        .poll(() => documentRoot.evaluate((root) => root.scrollHeight - root.clientHeight))
        .toBe(0);
      if (shots !== undefined) {
        await page.mouse.move(0, 0);
        await page.waitForFunction(() => document.fonts.status === 'loaded');
        await shot.screenshot({
          animations: 'disabled',
          path: path.join(shots, `composer-popover-open-${scheme}-${String(width)}.png`),
        });
      }
      await page.keyboard.press('Escape');
      await page.locator('[data-composer-popover]').waitFor({ state: 'hidden' });
    } finally {
      await page.close();
    }
  });
});
