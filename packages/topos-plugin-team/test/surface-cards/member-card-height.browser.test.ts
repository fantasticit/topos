import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  MIN_NONTEXT_CONTRAST,
  compositeOver,
  contrastOfRgb,
  rgbOf,
  type Rgb,
} from '../support/contrast-support.js';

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

  it.each([
    { width: 1200, scheme: 'light' },
    { width: 390, scheme: 'dark' },
  ])('长内容铺满卡片，卡内没有纵向滚动：$width / $scheme', async ({ width, scheme }) => {
    const page = await browser.newPage({ viewport: { width, height: 96 } });
    try {
      await page.goto(
        `${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards&scheme=${scheme}`,
      );
      const trail = page.locator('[data-member-trail-rows]').first();
      await trail.waitFor();
      const before = await cardGeometry(page);
      const lineHeight = 20;
      const lines = 200;
      await trail.evaluate((node, size) => {
        const long = document.createElement('div');
        long.style.height = `${String(size)}px`;
        node.append(long);
      }, lineHeight * lines);
      const after = await cardGeometry(page);
      const scrollers = await page.locator('[data-member-name]').evaluateAll(
        (cards) =>
          cards
            .flatMap((card) => [card, ...card.querySelectorAll('*')])
            .filter((node) => node.scrollHeight > node.clientHeight + 1)
            .filter((node) => /auto|scroll/.test(getComputedStyle(node).overflowY)).length,
      );

      expect(after.card).toBeGreaterThanOrEqual(before.card + lineHeight * lines);
      expect(scrollers).toBe(0);
    } finally {
      await page.close();
    }
  });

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

/**
 * 主题值由浏览器渲染本插件真实预览后读取，测试不穿过公开 CSS 入口去读平台源码。
 * 底环压在卡片边框上，读取实际绘制层的背景与卡片计算样式后按 alpha 合成，
 * 再检验对卡片底的 3:1 与亮头对底环的 1.5:1。
 */
function computedColor(value: string): { rgb: Rgb; alpha: number } {
  const match = /rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)/u.exec(value);
  if (match === null) {
    throw new Error(`无法读取浏览器计算色值：${value}`);
  }
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: match[4] === undefined ? 1 : Number(match[4]),
  };
}

describe('运行中描边在真实主题下保持可辨识', () => {
  it('重建界面根后恢复用户收起的卡', async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards`);
      const card = page.locator('[data-member-status="running"]').first();
      await card.waitFor();
      await card.locator('[data-member-toggle]').click();
      await page.waitForFunction(
        () =>
          document
            .querySelector('[data-member-status="running"]')
            ?.getAttribute('data-member-collapsed') === 'true',
      );
      await page.evaluate(() =>
        (window as Window & { remountCards?: () => void }).remountCards?.(),
      );
      await card.waitFor();
      expect(await card.getAttribute('data-member-collapsed')).toBe('true');
      expect(await card.locator('[data-member-details]').count()).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('极高卡与收起后亮头路径都按实际周长更新，减少动态效果撤掉亮头', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    try {
      await page.goto(`${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards`);
      const card = page.locator('[data-member-status="running"]').first();
      const trail = card.locator('[data-member-trail-rows]');
      await trail.waitFor();
      await trail.evaluate((node) => {
        const long = document.createElement('div');
        long.style.height = '4000px';
        node.append(long);
      });
      const edge = card.locator('[data-member-flow] svg:last-child rect:last-child');
      await expect
        .poll(async () => Number(await edge.getAttribute('height')))
        .toBeGreaterThan(4000);
      const expanded = await edge.evaluate((node) => {
        const rect = node as SVGRectElement;
        const dash = Number(rect.getAttribute('stroke-dasharray')?.split(' ')[0]);
        return { length: rect.getTotalLength(), dash, height: Number(rect.getAttribute('height')) };
      });
      expect(expanded.length).toBeGreaterThan(8000);
      expect(expanded.dash).toBe(72);
      expect(expanded.height).toBeGreaterThan(4000);

      await card.locator('[data-member-toggle]').click();
      await expect.poll(async () => Number(await edge.getAttribute('height'))).toBeLessThan(200);
      const collapsed = await edge.evaluate((node) => (node as SVGRectElement).getTotalLength());
      expect(collapsed).toBeLessThan(expanded.length);
      await page.evaluate(() => {
        document.documentElement.dataset['motion'] = 'reduce';
      });
      expect(await edge.evaluate((node) => getComputedStyle(node).display)).toBe('none');
      expect(
        await card
          .locator('[data-member-flow] svg:last-child rect:first-child')
          .evaluate((node) => getComputedStyle(node).display),
      ).not.toBe('none');
      await page.evaluate(() => {
        delete document.documentElement.dataset['motion'];
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      expect(await edge.evaluate((node) => getComputedStyle(node).display)).toBe('none');
    } finally {
      await page.close();
    }
  });

  it.each(['light', 'dark'] as const)('%s：底环与亮头都有足够对比度', async (scheme) => {
    const page = await browser.newPage();
    try {
      await page.goto(
        `${server.resolvedUrls?.local[0]}test/surface-preview/index.html?view=cards&scheme=${scheme}`,
      );
      const beam = page.locator('[data-member-flow]').first();
      await beam.waitFor();
      const paint = await beam.evaluate((node) => {
        const card = node.closest('[data-member-name]');
        const edge = node.querySelector('svg:last-child rect:first-child');
        if (card === null || edge === null) {
          throw new Error('运行中描边或卡片未完成渲染');
        }
        const root = getComputedStyle(document.documentElement);
        return {
          head: root.getPropertyValue('--tone-blue'),
          border: getComputedStyle(card).borderColor,
          card: getComputedStyle(card).backgroundColor,
          edge: getComputedStyle(edge).stroke,
        };
      });
      const edge = computedColor(paint.edge);
      expect(edge.alpha).toBeGreaterThan(0);
      expect(edge.alpha).toBeLessThan(1);
      const head = rgbOf(paint.head);
      const ring = compositeOver(edge.rgb, edge.alpha, computedColor(paint.border).rgb);
      expect(contrastOfRgb(ring, computedColor(paint.card).rgb)).toBeGreaterThanOrEqual(
        MIN_NONTEXT_CONTRAST,
      );
      expect(contrastOfRgb(head, ring)).toBeGreaterThanOrEqual(1.5);
    } finally {
      await page.close();
    }
  });
});
