/**
 * Wire：对话区的几何不随悬停与右侧栏开合跳动（topos-conversation-layout-stability）。
 * 真实的会话视图与输入框，只有后台服务是内存替身。几何只有真浏览器算得出来。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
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
}, 180_000);

afterAll(async () => {
  await server?.close();
});

const composerBody = '[data-composer-body]';

function frameOf(page: Page, selector: string) {
  return page.$eval(selector, (element) => {
    const frame = element.getBoundingClientRect();
    return { left: frame.left, right: frame.right, top: frame.top, bottom: frame.bottom };
  });
}

async function openWorkspace(browser: Browser, width: number) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark`);
  await page.locator(composerBody).waitFor();
  return page;
}

async function toggleInspector(page: Page) {
  await page.locator('[data-inspector-toggle]').click();
}

describe.each([
  ['chromium', chromium],
  ['webkit', webkit],
] as const)('%s', (_name, engine) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await engine.launch();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it.each([1000, 860])('窗口 %i：开合右侧栏时输入框高度与底边不变', async (width) => {
    const page = await openWorkspace(browser, width);
    try {
      const before = await frameOf(page, composerBody);

      await toggleInspector(page);
      await expect
        .poll(() => page.locator('[data-work-area]').getAttribute('data-inspector-open'))
        .toBe('true');
      const opened = await frameOf(page, composerBody);
      await toggleInspector(page);
      await expect
        .poll(() => page.locator('[data-work-area]').getAttribute('data-inspector-open'))
        .toBe('false');
      const closed = await frameOf(page, composerBody);

      expect(opened.right - opened.left).toBeLessThanOrEqual(480);
      for (const frame of [opened, closed]) {
        expect(frame.bottom - frame.top).toBe(before.bottom - before.top);
        expect(frame.bottom).toBe(before.bottom);
      }
    } finally {
      await page.close();
    }
  });

  it('收成图标后工具栏一行放得下，读屏名称不变，点开仍是原来的菜单', async () => {
    const page = await openWorkspace(browser, 860);
    try {
      await toggleInspector(page);
      await expect
        .poll(() => page.locator('[data-work-area]').getAttribute('data-inspector-open'))
        .toBe('true');

      const workspace = await frameOf(page, '[data-workspace-pick]');
      const thinking = await frameOf(page, '[data-composer-thinking]');
      const body = await frameOf(page, composerBody);
      expect(thinking.top).toBe(workspace.top);
      expect(thinking.right).toBeLessThan(body.right);
      // 长模型名只能省略，不能压到发送钮底下。
      const model = await frameOf(page, '[data-composer-model]');
      const send = await frameOf(page, '[data-composer-send]');
      expect(model.right).toBeLessThanOrEqual(thinking.left);
      expect(thinking.right).toBeLessThanOrEqual(send.left);
      await page.getByRole('button', { name: '思考：关闭思考' }).waitFor();
      await page.locator('[data-permission-pick]').click();
      await page.locator('[data-permission-menu]').waitFor();
    } finally {
      await page.close();
    }
  });

  it('输入框够宽时标签全部显示', async () => {
    const page = await openWorkspace(browser, 1440);
    try {
      await toggleInspector(page);
      const label = await frameOf(page, '[data-workspace-pick] > span');
      expect(label.right - label.left).toBeGreaterThan(1);
    } finally {
      await page.close();
    }
  });

  it('悬停图片卡片时几何不变', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark&part=image`);
      const tile = page.locator('[data-image-grid] button').first();
      await tile.waitFor();
      await page.locator('[data-image-grid] img').first().waitFor();
      const box = async () => tile.evaluate((node) => node.getBoundingClientRect().toJSON());
      const before = await box();

      await tile.hover();
      // 过渡时长取整到足够结束：判据是落定之后的几何，这一下不是在等某个具体时刻。
      await page.waitForFunction(
        (node) => (node?.getAnimations() ?? []).length === 0,
        await tile.elementHandle(),
      );

      expect(await box()).toEqual(before);
    } finally {
      await page.close();
    }
  });
});
