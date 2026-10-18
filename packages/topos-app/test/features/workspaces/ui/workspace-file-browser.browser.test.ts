import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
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
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('亮暗及宽窄窗口中目录与只读预览同时可用', async () => {
  for (const [width, scheme, captureName] of [
    [700, 'light', 'narrow'],
    [1440, 'light', 'light'],
    [1440, 'dark', 'dark'],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.goto(`${baseUrl}gallery/workspace-file-browser-preview.html?scheme=${scheme}`);
      const tree = page.getByRole('region', { name: '工作区目录' });
      const preview = page.getByRole('region', { name: '文件预览' });
      await tree.getByRole('treeitem', { name: 'src' }).click();
      await tree.getByRole('treeitem', { name: 'App.tsx' }).click();
      await page.locator('[data-preview-overlay]').waitFor();
      await page.locator('[data-monaco-preview] .monaco-editor').waitFor();
      expect(await page.locator('[data-monaco-preview]').isVisible()).toBe(true);
      const editorText = page.locator('[data-monaco-preview] .view-lines');
      await page.waitForFunction(() =>
        document
          .querySelector('[data-monaco-preview] .view-lines')
          ?.textContent?.replaceAll('\u00a0', ' ')
          .includes('export function App'),
      );
      if (process.env.CAPTURE_MONACO === '1') {
        await page.screenshot({
          path: path.resolve(
            root,
            `../../openspec/changes/topos-monaco-file-preview/assets/acceptance-${captureName}.png`,
          ),
        });
      }
      if (width === 1440 && scheme === 'light') {
        await page.evaluate(() => {
          document.documentElement.dataset.scheme = 'dark';
        });
        await page.locator('[data-monaco-preview] .monaco-editor.vs-dark').waitFor();
        await page.evaluate(() => {
          document.documentElement.dataset.scheme = 'light';
        });
        await page.locator('[data-monaco-preview] .monaco-editor.vs').waitFor();

        await page.getByRole('button', { name: '关闭预览' }).focus();
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('[data-monaco-preview]') !== null,
          ),
        ).toBe(true);
        await page.keyboard.press('Shift+Tab');
        expect(
          await page
            .getByRole('button', { name: '关闭预览' })
            .evaluate((el) => el === document.activeElement),
        ).toBe(true);
      }

      await editorText.click();
      expect(
        await page.evaluate(
          () => document.activeElement?.closest('[data-monaco-preview]') !== null,
        ),
      ).toBe(true);
      await page.keyboard.insertText('CHANGED');
      expect(await editorText.textContent()).not.toContain('CHANGED');

      if (width === 1440 && scheme === 'light') {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.keyboard.press('ControlOrMeta+A');
        await page.keyboard.press('ControlOrMeta+C');
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
          'export function App',
        );

        await page.evaluate(() => {
          (window as unknown as { updateGalleryApp: (value: string) => void }).updateGalleryApp(
            'export const refreshed = true;\n',
          );
        });
        await page.waitForFunction(() =>
          document
            .querySelector('[data-monaco-preview] .view-lines')
            ?.textContent?.replaceAll('\u00a0', ' ')
            .includes('refreshed = true'),
        );
        await page.evaluate(() => {
          (window as unknown as { updateGalleryApp: (value: string) => void }).updateGalleryApp(
            `export const longLine = '${'x'.repeat(1_000)}';\n`,
          );
        });
        await page.waitForFunction(() =>
          document
            .querySelector('[data-monaco-preview] .view-lines')
            ?.textContent?.includes('longLine'),
        );
        const editorWidth = await page
          .locator('[data-monaco-preview] .monaco-editor')
          .evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
        expect(editorWidth.scroll).toBeLessThanOrEqual(editorWidth.client + 1);
      }

      await tree.getByRole('treeitem', { name: 'config.json' }).click();
      await page.waitForFunction(() =>
        document
          .querySelector('[data-monaco-preview] .view-lines')
          ?.textContent?.replaceAll('\u00a0', ' ')
          .includes('"preview": true'),
      );
      expect(await editorText.textContent()).not.toContain('export function App');

      await tree.getByRole('treeitem', { name: 'README.md' }).click();
      await page.locator('[data-preview-markdown]').waitFor();
      expect(await page.locator('[data-monaco-preview]').count()).toBe(0);

      const treeBox = await tree.boundingBox();
      const previewBox = await preview.boundingBox();
      expect(treeBox).not.toBeNull();
      expect(previewBox).not.toBeNull();
      expect(treeBox!.x + treeBox!.width).toBeLessThanOrEqual(previewBox!.x + 1);
      expect(Math.abs(treeBox!.y - previewBox!.y)).toBeLessThan(1);
      expect(treeBox!.height).toBeGreaterThan(0);
      expect(previewBox!.width).toBeGreaterThan(0);

      await page.getByRole('button', { name: '关闭预览' }).click();
      expect(await tree.isVisible()).toBe(true);
      expect(await preview.isVisible()).toBe(true);
      await tree.getByRole('treeitem', { name: 'App.tsx' }).click();
      await page.locator('[data-monaco-preview] .view-lines').click();
      await page.keyboard.press('Escape');
      expect(await tree.isVisible()).toBe(false);
    } finally {
      await page.close();
    }
  }
}, 60_000);
