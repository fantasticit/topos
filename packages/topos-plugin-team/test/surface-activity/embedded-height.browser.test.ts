import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tokens = createRequire(import.meta.url).resolve('@topos/ui/shared/theme/tokens.css');
const embedded = path.resolve(import.meta.dirname, '../../src/surface-cards/standalone.css');
const fixture = pathToFileURL(path.join(import.meta.dirname, 'embedded-height.html')).href;

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser.close();
});

async function renderedHeightOf(page: Page): Promise<{ before: number; after: number }> {
  await page.goto(fixture);
  // CSS 必须作为文件 URL 加载：公开导出里的相对 @import 才会按 CSS 文件路径解析。
  await page.addStyleTag({ url: pathToFileURL(tokens).href });
  const before = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('#root');
    if (root === null) {
      throw new Error('缺少插件界面的根节点。');
    }
    const content = document.createElement('div');
    content.style.height = '320px';
    root.append(content);
    return {
      root: root.getBoundingClientRect().height,
      content: content.getBoundingClientRect().height,
    };
  });
  // 先证实全屏根规则已加载、真实问题可复现，避免测试在 @import 失效时假绿。
  expect(before.root).toBeLessThan(before.content);
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('#root');
    if (root === null) {
      throw new Error('缺少插件界面的根节点。');
    }
    new ResizeObserver(() => {
      document.documentElement.dataset['reportedHeight'] = String(
        Math.ceil(root.getBoundingClientRect().height),
      );
    }).observe(root);
  });
  await page.addStyleTag({ path: embedded });
  await page.waitForFunction(
    () => Number(document.documentElement.dataset['reportedHeight']) >= 320,
    undefined,
    { timeout: 1_500 },
  );
  const after = await page.evaluate(() =>
    Number(document.documentElement.dataset['reportedHeight']),
  );
  return { before: before.root, after };
}

describe('会话内嵌界面的内容高度上报', () => {
  it.each([
    { width: 600, scheme: 'light' },
    { width: 390, scheme: 'dark' },
  ])('$scheme $width：内容高于 iframe 初始落点时仍能上报完整高度', async ({ width, scheme }) => {
    const page = await browser.newPage({ viewport: { width, height: 96 } });
    try {
      await page.addInitScript((value) => {
        document.documentElement.dataset['scheme'] = value;
      }, scheme);
      const heights = await renderedHeightOf(page);
      expect(heights.after).toBeGreaterThan(heights.before);
    } finally {
      await page.close();
    }
  });
});
