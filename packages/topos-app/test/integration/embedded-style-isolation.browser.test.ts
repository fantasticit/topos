/**
 * embedded 插件的运行时注入样式不得动宿主：挂载与卸载插件期间，宿主按钮的几何与
 * 变量逐帧不变。回归「切换插件页时侧栏目录树抖动」——插件与宿主各带一份
 * cssinjs，同一份主题的 CSS 变量节点按内容哈希共用一个 `<style>`，插件卸载时把它删了。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Browser, type Page } from 'playwright';
import { build, createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { embeddedSurfaceBuild } from '../../../../tools/vite-embedded-surface.mjs';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PLUGIN_URL = 'http://plugin.invalid/embedded.js';
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;
let pluginCode = '';

beforeAll(async () => {
  const embedded = embeddedSurfaceBuild(root, 'test/embedded-style-isolation.plugin.tsx');
  const output = await build({
    ...embedded,
    plugins: [...embedded.plugins],
    root,
    configFile: false,
    esbuild: { jsxDev: false },
    logLevel: 'silent',
    resolve: { alias: { '@': path.join(root, 'src') } },
  });
  const chunk = (Array.isArray(output) ? output[0] : output) as {
    output: readonly { type: string; code?: string }[];
  };
  pluginCode = chunk.output.find((item) => item.type === 'chunk')?.code ?? '';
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
  browser = await webkit.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openHost(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.setDefaultTimeout(10_000);
  await page.route(PLUGIN_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      headers: { 'access-control-allow-origin': '*' },
      body: pluginCode,
    }),
  );
  await page.goto(`${baseUrl}test/embedded-style-isolation.html`, { timeout: 30_000 });
  await page.locator('[data-fixture-entry]').waitFor();
  return page;
}

describe('embedded 插件的样式隔离', () => {
  it('挂载与卸载插件期间，宿主按钮逐帧的几何与变量不变', async () => {
    const page = await openHost();
    try {
      await page.evaluate(() => {
        const entry = document.querySelector<HTMLElement>('[data-fixture-entry]') as HTMLElement;
        const seen = new Set<string>();
        const tick = (): void => {
          const rect = entry.getBoundingClientRect();
          const style = getComputedStyle(entry);
          seen.add(
            [
              rect.top,
              rect.left,
              rect.width,
              rect.height,
              style.paddingLeft,
              style.paddingTop,
              style.fontSize,
              style.lineHeight,
              style.getPropertyValue('--ant-button-padding-inline'),
              style.getPropertyValue('--ant-control-height'),
            ].join('|'),
          );
          requestAnimationFrame(tick);
        };
        tick();
        (window as unknown as { __seen: Set<string> }).__seen = seen;
      });
      const baseline = await page.evaluate(
        () => (window as unknown as { __seen: Set<string> }).__seen.size,
      );
      expect(baseline).toBe(1);
      await page.evaluate(async (url) => {
        window.__unmountEmbedded = await window.__mountEmbedded(url);
      }, PLUGIN_URL);
      await page.locator('body > div button', { hasText: '插件按钮' }).waitFor();
      await page.evaluate(() => window.__unmountEmbedded());
      await page.evaluate(
        () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
      );
      const distinct = await page.evaluate(
        () => (window as unknown as { __seen: Set<string> }).__seen.size,
      );
      expect(distinct).toBe(1);
    } finally {
      await page.close();
    }
  });
});
