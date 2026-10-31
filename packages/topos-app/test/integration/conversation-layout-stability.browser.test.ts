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

async function openWorkspace(browser: Browser, width: number, extra = '') {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark${extra}`);
  await page.locator(composerBody).waitFor();
  return page;
}

async function toggleInspector(page: Page, open: boolean) {
  await page.locator('[data-inspector-toggle]').click();
  await expect
    .poll(() => page.locator('[data-work-area]').getAttribute('data-inspector-open'))
    .toBe(String(open));
}

/** 这个控件的中心点点得到它自己：几何不重叠，也没有被别的东西盖住。 */
async function clickable(page: Page, selector: string) {
  return page.$eval(selector, (element) => {
    const frame = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      frame.left + frame.width / 2,
      frame.top + frame.height / 2,
    );
    return hit !== null && (element === hit || element.contains(hit));
  });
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

      await toggleInspector(page, true);
      const opened = await frameOf(page, composerBody);
      await toggleInspector(page, false);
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
    const page = await openWorkspace(browser, 820);
    try {
      await toggleInspector(page, true);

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
      // 模型是这一档唯一还显示文字的控件，要露出足够认出它的几个字。
      const modelName = await frameOf(page, '[data-composer-model] > span');
      expect(modelName.right - modelName.left).toBeGreaterThanOrEqual(48);
      // 图标是这一档唯一看得见的东西，不许被挤窄。
      const icon = await frameOf(page, '[data-composer-compact-icon]');
      expect(icon.right - icon.left).toBe(icon.bottom - icon.top);
      expect(icon.right - icon.left).toBeGreaterThan(0);
      await page.getByRole('button', { name: '思考：关闭思考' }).waitFor();
      await page.locator('[data-permission-pick]').click();
      await page.locator('[data-permission-menu]').waitFor();
    } finally {
      await page.close();
    }
  });

  it.each([1000, 860])('窗口 %i：长名字的召唤芯片只省略，不遮挡模型与发送', async (width) => {
    const page = await openWorkspace(browser, width, '&summon=long');
    try {
      await toggleInspector(page, true);
      await page.locator('[data-summon-chip]').waitFor();

      const body = await frameOf(page, composerBody);
      const send = await frameOf(page, '[data-composer-send]');
      expect(send.right).toBeLessThanOrEqual(body.right);
      for (const control of ['[data-composer-model]', '[data-composer-send]']) {
        expect(await clickable(page, control)).toBe(true);
      }
    } finally {
      await page.close();
    }
  });

  it('输入框够宽时标签全部显示', async () => {
    const page = await openWorkspace(browser, 1440);
    try {
      await toggleInspector(page, true);
      const label = await frameOf(page, '[data-workspace-pick] > span');
      expect(label.right - label.left).toBeGreaterThan(1);
    } finally {
      await page.close();
    }
  });

  it('悬停图片卡片时几何不变，描边确实变了', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark&part=image`);
      const tile = page.locator('[data-image-grid] button').first();
      await tile.waitFor();
      await page.locator('[data-image-grid] img').first().waitFor();
      const settled = async () => {
        await page.waitForFunction(
          (node) => (node?.getAnimations() ?? []).length === 0,
          await tile.elementHandle(),
        );
        return tile.evaluate((node) => ({
          box: node.getBoundingClientRect().toJSON() as unknown,
          border: getComputedStyle(node).borderTopColor,
        }));
      };
      const before = await settled();

      await tile.hover();
      const hovered = await settled();

      expect(hovered.box).toEqual(before.box);
      expect(hovered.border).not.toBe(before.border);
    } finally {
      await page.close();
    }
  });
});
