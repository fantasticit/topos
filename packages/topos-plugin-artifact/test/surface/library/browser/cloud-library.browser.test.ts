import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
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

it.each(['light', 'dark'] as const)(
  '云端资料在 %s 主题下可浏览并展开版本，窄窗口不溢出',
  async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 1080, height: 760 } });
    await page.goto(`${baseUrl}test/surface/library/browser/cloud-library.html?scheme=${scheme}`);
    await expect
      .poll(() => page.getByRole('button', { name: '项目简报.pdf', exact: true }).count())
      .toBe(1);
    await page.getByRole('button', { name: '项目简报.pdf的操作' }).click();
    await page.getByRole('menuitem', { name: '版本记录' }).click();
    await page.getByRole('menuitem', { name: '版本记录' }).waitFor({ state: 'hidden' });
    await expect.poll(() => page.getByRole('button', { name: '恢复为新版本' }).count()).toBe(2);
    if (process.env['TOPOS_UPDATE_LIBRARY_SCREENSHOTS'] === '1') {
      const assets = path.resolve(root, '../../openspec/changes/topos-library-completion/assets');
      await page.screenshot({ path: path.join(assets, `library-implemented-${scheme}.png`) });
    }
    await page.setViewportSize({ width: 680, height: 760 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    const longName = page.getByRole('button', {
      name: '2026 年跨部门长期计划与评审记录终稿修订版补充说明附件.md',
      exact: true,
    });
    await expect
      .poll(() => longName.getAttribute('title'))
      .toBe('2026 年跨部门长期计划与评审记录终稿修订版补充说明附件.md');
    await page.close();
  },
);

it('隔离界面的内容策略允许图片预览', async () => {
  const page = await browser.newPage();
  await page.goto(`${baseUrl}test/surface/library/browser/cloud-library.html`);
  await page.getByRole('button', { name: '封面.png', exact: true }).click();
  const preview = page.getByRole('img', { name: '封面.png' });
  await expect
    .poll(() => preview.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBe(1);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '下载文件' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('封面.png');
  await page.close();
});
