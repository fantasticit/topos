import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PANES = ['workspaces', 'plugins', 'extension'] as const;

let server: ViteDevServer;
let browser: Browser;
let page: Page;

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
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/tab-body-rhythm.html`);
  await page.locator('[data-pane="extension"] [data-page-span]').waitFor();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function geometry() {
  return page.evaluate(
    (panes) =>
      panes.map((pane) => {
        const section = document.querySelector<HTMLElement>(`[data-pane="${pane}"]`)!;
        const title = section.querySelector<HTMLElement>('[data-testid="workbar-title"]')!;
        const body = section.querySelector<HTMLElement>('[data-page-body]')!;
        const span = section.querySelector<HTMLElement>('[data-first-segment]')!;
        const sectionBox = section.getBoundingClientRect();
        const titleBox = title.getBoundingClientRect();
        const spanBox = span.getBoundingClientRect();
        const style = getComputedStyle(body);
        return {
          pane,
          fontSize: getComputedStyle(title).fontSize,
          fontWeight: getComputedStyle(title).fontWeight,
          titleLeft: Math.round(titleBox.left - sectionBox.left),
          titleTop: Math.round(titleBox.top - sectionBox.top),
          paddingLeft: style.paddingLeft,
          paddingRight: style.paddingRight,
          spanLeft: Math.round(spanBox.left - sectionBox.left),
          spanRight: Math.round(sectionBox.right - spanBox.right),
        };
      }),
    PANES,
  );
}

async function tabRhythm() {
  return page.locator('[data-pane="plugins"]').evaluate((host) => {
    const nav = host.querySelector<HTMLElement>('.ant-tabs-nav');
    const content = host.querySelector<HTMLElement>('.ant-tabs-content-active');
    const column = host.querySelector<HTMLElement>('[data-tab-body="fixture"]');
    if (nav === null || content === null || column === null) {
      throw new Error('通用插件目录缺少平台页签结构');
    }
    const segments = Array.from(
      column.querySelectorAll<HTMLElement>(':scope > [data-rhythm-segment]'),
    );
    const gap = Number.parseFloat(getComputedStyle(column).rowGap);
    const first = segments[0];
    if (first === undefined) {
      throw new Error('通用插件目录缺少正文分段');
    }
    return {
      contentChildren: content.children.length,
      gap,
      firstSegment: first.getBoundingClientRect().top - nav.getBoundingClientRect().bottom,
      jumps: segments.slice(1).map((segment, index) => {
        const previous = segments[index]!;
        return segment.getBoundingClientRect().top - previous.getBoundingClientRect().bottom;
      }),
      strayMargins: segments.flatMap((segment) => {
        const style = getComputedStyle(segment);
        return Number.parseFloat(style.marginTop) === 0 &&
          Number.parseFloat(style.marginBottom) === 0
          ? []
          : [`${style.marginTop}/${style.marginBottom}`];
      }),
    };
  });
}

describe('宿主一级页面的最终几何', () => {
  it('共享页签按调用方要求隐藏整行分隔线', async () => {
    const nav = page.getByTestId('shared-pane-tabs-divider').locator('.ant-tabs-nav');
    await expect.poll(() => nav.count()).toBe(2);
    const dividerVisible = await nav.evaluateAll((items) =>
      items.map((item) => getComputedStyle(item, '::before').display !== 'none'),
    );
    expect(dividerVisible).toEqual([true, false]);
  });

  it('平台页签线到正文与列内每一跳共用同一笔间距', async () => {
    const rhythm = await tabRhythm();
    expect(rhythm.contentChildren).toBe(1);
    expect(rhythm.gap).toBeGreaterThan(0);
    expect(Math.abs(rhythm.firstSegment - rhythm.gap)).toBeLessThanOrEqual(0.5);
    expect(rhythm.jumps.every((jump) => Math.abs(jump - rhythm.gap) <= 0.5)).toBe(true);
    expect(rhythm.strayMargins).toEqual([]);
  });

  it('内置页、插件目录与未知扩展路由的标题带一致', async () => {
    const rows = await geometry();
    const first = rows[0]!;
    expect(rows.map(({ fontSize }) => fontSize)).toEqual(rows.map(() => first.fontSize));
    expect(rows.map(({ fontWeight }) => fontWeight)).toEqual(rows.map(() => first.fontWeight));
    expect(rows.map(({ titleLeft }) => titleLeft)).toEqual(rows.map(() => first.titleLeft));
    expect(rows.map(({ titleTop }) => titleTop)).toEqual(rows.map(() => first.titleTop));
  });

  it('三类路由的正文页边距与实际内容沿只有一个来源', async () => {
    const rows = await geometry();
    const first = rows[0]!;
    expect(Number.parseFloat(first.paddingLeft)).toBeGreaterThan(0);
    expect(rows.map(({ paddingLeft, paddingRight }) => `${paddingLeft}/${paddingRight}`)).toEqual(
      rows.map(() => `${first.paddingLeft}/${first.paddingRight}`),
    );
    expect(
      rows.map(({ spanLeft, spanRight }) => `${String(spanLeft)}/${String(spanRight)}`),
    ).toEqual(rows.map(() => `${String(first.spanLeft)}/${String(first.spanRight)}`));
  });

  it('宿主正文槽是唯一滚动容器，内层内容不再造滚动区', async () => {
    for (const pane of PANES) {
      const body = page.locator(`[data-page-body="${pane}"]`);
      const first = page.locator(`[data-first-segment="${pane}"]`);
      const nested = page.locator(`[data-nested-region="${pane}"]`);
      const before = await first.evaluate((node) => node.getBoundingClientRect().top);
      const ownership = await body.evaluate((node) => ({
        scrollable: node.scrollHeight > node.clientHeight,
        overflow: getComputedStyle(node).overflowY,
      }));
      expect(ownership.scrollable).toBe(true);
      expect(ownership.overflow).not.toBe('hidden');
      expect(await nested.evaluate((node) => getComputedStyle(node).overflowY)).toBe('visible');
      await body.evaluate((node) => {
        node.scrollTop = 180;
      });
      await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      expect(await first.evaluate((node) => node.getBoundingClientRect().top)).toBeLessThan(before);
      await body.evaluate((node) => {
        node.scrollTop = 0;
      });
    }
  });

  it.each([1200, 520])('内嵌扩展在 %ipx 下滚到底仍留出宿主页脚', async (width) => {
    await page.setViewportSize({ width, height: 900 });
    try {
      const body = page.locator('[data-page-body="extension"]');
      const gap = await body.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
        const content = node.querySelector<HTMLElement>('[data-page-span]')!;
        const actual =
          node.getBoundingClientRect().top +
          node.clientHeight -
          content.getBoundingClientRect().bottom;
        const expected = Number.parseFloat(getComputedStyle(node).paddingBottom);
        node.scrollTop = 0;
        return { actual, expected };
      });
      expect(gap.expected).toBeGreaterThan(0);
      expect(Math.abs(gap.actual - gap.expected)).toBeLessThanOrEqual(1);
    } finally {
      await page.setViewportSize({ width: 1200, height: 900 });
    }
  });

  it('Windows 压缩标题栏下只由宿主为插件目录补偿顶部安全距离', async () => {
    await page.evaluate(() => {
      document.documentElement.dataset.platform = 'windows';
      document.documentElement.dataset.titlebar = 'overlay';
    });
    const paddings = await page.evaluate(
      (panes) =>
        panes.map((pane) => {
          const bar = document.querySelector<HTMLElement>(
            `[data-pane="${pane}"] [data-workbar-layout="pane"]`,
          )!;
          return Number.parseFloat(getComputedStyle(bar).paddingTop);
        }),
      PANES,
    );
    expect(paddings[0]).toBe(paddings[2]);
    expect(paddings[1]).toBeGreaterThan(paddings[0]!);
    await page.evaluate(() => {
      delete document.documentElement.dataset.platform;
      delete document.documentElement.dataset.titlebar;
    });
  });
});
