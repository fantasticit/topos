/**
 * 对话正文与输入区必须共用同一个水平坐标系。
 *
 * 这条只能由真浏览器验证：左侧对话目录曾通过单边增加滚动区 padding 给自己让路，
 * 两个子元素虽然都写着 `margin: auto`，实际却在不同宽度的容器里居中，正文因此向右
 * 偏了半个补偿量。jsdom 没有布局，读 CSS 字符串也证明不了最终几何。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

interface HorizontalFrame {
  readonly left: number;
  readonly right: number;
  readonly centre: number;
}

async function horizontalFrameOf(page: Page, selector: string): Promise<HorizontalFrame> {
  return page.$eval(selector, (element) => {
    const frame = element.getBoundingClientRect();
    return { left: frame.left, right: frame.right, centre: frame.left + frame.width / 2 };
  });
}

async function contentFrameOf(page: Page, selector: string): Promise<HorizontalFrame> {
  return page.$eval(selector, (element) => {
    const frame = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const left =
      frame.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);
    const right =
      frame.right -
      Number.parseFloat(style.borderRightWidth) -
      Number.parseFloat(style.paddingRight);
    return { left, right, centre: left + (right - left) / 2 };
  });
}

async function openConversation(width: number, scheme: 'light' | 'dark'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(20_000);
  await page.goto(`${baseUrl}app.html?conversation&scheme=${scheme}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
  });
  await page.locator('[data-composer-dock="bottom"]').waitFor();
  await page.locator('[data-assistant-body="true"]').first().waitFor();
  return page;
}

describe('聊天内容轴', () => {
  for (const [width, scheme] of [
    [1440, 'light'],
    [800, 'dark'],
  ] as const) {
    it(`${width}px ${scheme} 主题下正文与输入区共用水平中心和文字起点`, async () => {
      const page = await openConversation(width, scheme);
      const list = await horizontalFrameOf(page, '[data-scroll-pane="true"] > div:first-child');
      const composer = await horizontalFrameOf(page, '[data-composer="true"]');
      const answer = await contentFrameOf(page, '[data-assistant-body="true"]');
      const editor = await contentFrameOf(page, '[data-composer-input="true"]');

      expect(Math.abs(list.centre - composer.centre)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(answer.left - editor.left)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(answer.right - editor.right)).toBeLessThanOrEqual(0.5);
      await expect(documentWidthOf(page)).resolves.toBe(width);
      const outline = page.locator('[data-conversation-outline="true"]');
      if (width === 1440) {
        const outlineFrame = await horizontalFrameOf(page, '[data-conversation-outline="true"]');
        expect(outlineFrame.right).toBeLessThanOrEqual(answer.left);
      } else {
        expect(await outline.isVisible()).toBe(false);
      }
      await page.close();
    }, 180_000);
  }
});

async function documentWidthOf(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}
