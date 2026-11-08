/**
 * Wire：转录正文里点一个工作区文件链接，右栏「工作区文件」真的打开并预览它
 * （topos-workspace-file-links，UX-02 / UX-03 / UX-04）。真实的会话视图、真实的文件栏 hook，
 * 只有后台服务是内存替身（`test/workspace-file-links.fixture.tsx`）。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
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

function fileLink(page: Page, path: string) {
  return page.locator(`[data-md-file-link][aria-label*="${path}"]`);
}

/**
 * 窄窗口（≤760px）里右栏是盖住整屏的浮层，正文点不到：按 Escape 关掉再点下一条，
 * 与用户在窄窗口里的路径一致。宽窗口右栏与正文并排，不用关。
 */
async function backToTranscript(page: Page, narrow: boolean) {
  if (narrow) {
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: '工作区文件' }).waitFor({ state: 'detached' });
  }
}

async function statusBar(page: Page) {
  return page.getByRole('region', { name: '工作区文件' }).locator('footer').innerText();
}

it.each([
  ['light', 1280],
  ['dark', 700],
] as const)(
  '点正文里的文件链接，右栏打开「工作区文件」并预览（%s，%i）',
  async (scheme, width) => {
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    try {
      await page.goto(`${baseUrl}test/workspace-file-links.html?scheme=${scheme}`);
      await page.locator('[data-md-file-link]').first().waitFor();
      expect(await page.locator('body').innerText()).not.toMatch(/blocked/i);

      await fileLink(page, 'out/a.png').first().click();
      const tab = page.getByRole('tab', { name: '工作区文件' });
      await expect.poll(() => tab.getAttribute('aria-selected')).toBe('true');
      await page.locator('[data-preview-id="out/a.png"]').waitFor();
      expect(await statusBar(page)).toContain('out/a.png');
      const row = page.getByRole('treeitem', { name: 'a.png' });
      expect(await row.getAttribute('aria-selected')).toBe('true');
      const narrow = width <= 760;
      await backToTranscript(page, narrow);

      // 工作区内的绝对路径：宿主换算成相对路径后同样打开。
      await fileLink(page, '/ws/notes/b.md').click();
      await page.locator('[data-preview-id="notes/b.md"]').waitFor();
      expect(await statusBar(page)).toContain('notes/b.md');
      await backToTranscript(page, narrow);

      // 工作区外的绝对路径：不打开，链接原地转成越界档。
      await fileLink(page, '/Volumes/素材/参考.png').click();
      await page.locator('[data-md-local-ref="unavailable"]', { hasText: '参考.png' }).waitFor();
      expect(await fileLink(page, '/Volumes/素材/参考.png').count()).toBe(0);
      expect(await page.getByRole('tab', { name: '工作区文件' }).count()).toBe(narrow ? 0 : 1);
      if (!narrow) {
        expect(await statusBar(page)).toContain('notes/b.md');
      }

      // 词法越界从一开始就不是可点元素。
      expect(await fileLink(page, '../shared').count()).toBe(0);

      // 文件不存在：右栏照常打开，三段式提示带路径，不含宿主原文。
      await fileLink(page, 'out/分镜-03.png').click();
      const alert = page.getByRole('region', { name: '文件预览' }).getByRole('alert');
      await alert.waitFor();
      expect(await alert.innerText()).toContain('out/分镜-03.png');
      expect(await page.locator('body').innerText()).not.toContain('宿主消息');
    } finally {
      await page.close();
    }
  },
  60_000,
);

it('键盘点开的绝对路径被宿主判越界后，焦点落在降级档上且看得见', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  try {
    await page.goto(`${baseUrl}test/workspace-file-links.html?scheme=light`);
    const link = fileLink(page, '/Volumes/素材/参考.png');
    await link.waitFor();
    await link.focus();
    await page.keyboard.press('Enter');
    const degraded = page.locator('[data-md-local-ref="unavailable"]', { hasText: '参考.png' });
    await degraded.waitFor();
    await expect
      .poll(() => degraded.evaluate((element) => element === document.activeElement))
      .toBe(true);
    // 键盘用户要能看见焦点停在哪：降级档被聚焦时画焦点环，而不是一个看不见的焦点。
    const outline = await degraded.evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(outline).not.toBe('none');
  } finally {
    await page.close();
  }
}, 60_000);

it('紧凑文件预览一次只展示一个内容面，返回目录后恢复文件焦点', async () => {
  const page = await browser.newPage({ viewport: { width: 520, height: 800 } });
  let releaseRead!: () => void;
  const read = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  try {
    await page.route('**/test/workspace-preview-ready', async (route) => {
      await read;
      await route.fulfill({ status: 204 });
    });
    await page.goto(`${baseUrl}test/workspace-file-links.html?scheme=dark&waitForPreview`);
    await fileLink(page, 'out/a.png').first().click();
    const browserPane = page.getByRole('region', { name: '工作区文件' });
    const preview = browserPane.getByRole('region', { name: '文件预览' });
    const back = preview.locator('button[data-close-preview]');
    await back.focus();
    releaseRead();
    await preview.locator('[data-preview-id="out/a.png"]').waitFor();
    expect(await browserPane.getByRole('tree').isVisible()).toBe(false);
    expect(await back.evaluate((button) => button === document.activeElement)).toBe(true);
    await back.press('Enter');
    await browserPane.getByRole('tree').waitFor();
    expect(await preview.isVisible()).toBe(false);
    const focusIsInTree = await browserPane
      .getByRole('tree')
      .evaluate((node) => node.contains(document.activeElement));
    expect(focusIsInTree).toBe(true);
  } finally {
    releaseRead();
    await page.close();
  }
}, 60_000);
