import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;

beforeAll(async () => {
  server = await createServer({
    root: packageRoot,
    resolve: { alias: { '@': path.join(packageRoot, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function cardGeometry(page: Page) {
  return page
    .locator('[data-member-name]')
    .first()
    .evaluate((card) => {
      const head = card.querySelector<HTMLElement>('[data-member-toggle]');
      const details = card.querySelector<HTMLElement>('[data-member-details]');
      return {
        card: card.getBoundingClientRect().height,
        head: head?.getBoundingClientRect().height ?? 0,
        details: details?.getBoundingClientRect().height ?? 0,
        collapsed: card.getAttribute('data-member-collapsed'),
      };
    });
}

describe('内嵌成员卡的可见展开', () => {
  it.each([
    { width: 600, scheme: 'light' },
    { width: 390, scheme: 'dark' },
  ])(
    '初始 96px 视口中能看见详情，收起后再展开会恢复可见高度：$width / $scheme',
    async ({ width, scheme }) => {
      const page = await browser.newPage({ viewport: { width, height: 96 } });
      try {
        await page.goto(
          `${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards&scheme=${scheme}`,
        );
        await page.locator('[data-member-name]').first().waitFor();
        const before = await cardGeometry(page);
        expect(before.collapsed).toBe('false');
        expect(before.details).toBeGreaterThan(0);
        expect(before.card).toBeGreaterThan(before.head);

        await page.locator('[data-member-toggle]').first().click();
        const closed = await cardGeometry(page);
        expect(closed.collapsed).toBe('true');
        expect(closed.card).toBeLessThan(before.card);

        await page.locator('[data-member-toggle]').first().click();
        const reopened = await cardGeometry(page);
        expect(reopened.collapsed).toBe('false');
        expect(reopened.details).toBeGreaterThan(0);
        expect(reopened.card).toBeGreaterThan(closed.card);
      } finally {
        await page.close();
      }
    },
  );

  it.each([1200, 390])('标题行在收缩对齐的容器里仍覆盖整张卡：%ipx', async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 600 } });
    try {
      await page.goto(`${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards`);
      const card = page.locator('[data-member-name]').first();
      await card.waitFor();
      // 宿主中的卡片可能采用收缩对齐；整行开关不能因此退回内容宽度。
      await page.addStyleTag({ content: '[data-member-name] { align-items: flex-start; }' });
      const cardBox = await card.boundingBox();
      const headBox = await card.locator('[data-member-toggle]').boundingBox();
      if (cardBox === null || headBox === null) {
        throw new Error('成员卡或标题行未完成布局');
      }
      await page.mouse.click(cardBox.x + cardBox.width - 20, headBox.y + headBox.height / 2);
      expect(await card.getAttribute('data-member-collapsed')).toBe('true');
    } finally {
      await page.close();
    }
  });

  it.each([1200, 390])('运行方式、状态和开合箭头保持同一行尾分组：%ipx', async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 600 } });
    try {
      await page.goto(`${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards`);
      const head = page.locator('[data-member-toggle]').first();
      await head.waitFor();
      const measure = () =>
        head.evaluate((node) => {
          const runtime = node.querySelector<HTMLElement>('[data-member-runtime]');
          const state = node.querySelector<HTMLElement>('[data-member-state-badge]');
          const arrow = node.lastElementChild;
          const card = node.closest<HTMLElement>('[data-member-name]');
          if (runtime === null || state === null || arrow === null || card === null) {
            throw new Error('成员卡右侧信息不完整');
          }
          return {
            runtimeToState:
              state.getBoundingClientRect().left - runtime.getBoundingClientRect().right,
            stateToArrow: arrow.getBoundingClientRect().left - state.getBoundingClientRect().right,
            arrowToEdge: card.getBoundingClientRect().right - arrow.getBoundingClientRect().right,
          };
        });
      for (const hasProject of [true, false]) {
        if (!hasProject) {
          await head.locator('[data-member-where]').evaluate((node) => node.remove());
        }
        const gaps = await measure();
        expect(gaps.runtimeToState).toBeLessThan(24);
        expect(gaps.stateToArrow).toBeLessThan(24);
        expect(gaps.arrowToEdge).toBeLessThan(24);
      }
    } finally {
      await page.close();
    }
  });
});
