// @vitest-environment node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viewport = { width: 1180, height: 760 };

interface Geometry {
  readonly paneHeightBefore: number;
  readonly paneHeightAfter: number;
  readonly rootScrollable: number;
  readonly ledgerScrollable: number;
  readonly detailScrollable: number;
  readonly ledgerScrolled: number;
  readonly detailStayed: number;
  readonly detailScrolled: number;
  readonly ledgerStayed: number;
  readonly shortCanvasHeight: number;
  readonly shortViewportHeight: number;
  readonly longReportedHeight: number;
  readonly shortReportedHeight: number;
  readonly leftOffsets: readonly number[];
  readonly markColorBefore: string;
  readonly markColorAfter: string;
}

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let geometry: Geometry;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    optimizeDeps: { entries: ['test/trajectory-layout.html'] },
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch();
  page = await browser.newPage({ viewport });
  page.setDefaultTimeout(10_000);
  const origin = server.resolvedUrls?.local[0] ?? '';
  await page.goto(`${origin}test/trajectory-layout.html`);
  const pane = page.locator('[data-trajectory-pane]');
  await pane.waitFor();
  const paneHeightBefore = await pane.evaluate((node) => node.getBoundingClientRect().height);
  await page.locator('[data-trajectory-ledger] button').first().click();
  await page.locator('[data-trajectory-detail]').waitFor();
  for (const name of ['概述', '内容', '来源']) {
    await page.getByRole('tab', { name }).click();
    expect(
      await page
        .locator('[data-trajectory-detail] [role="tabpanel"]')
        .evaluate((node) => getComputedStyle(node).overflowY),
    ).toBe('auto');
  }
  await page.getByRole('tab', { name: '内容' }).click();
  const shots = process.env['TOPOS_UI_IMPLEMENTATION_SHOTS'];
  if (shots !== undefined) {
    await page.screenshot({ path: path.join(shots, 'implementation-trajectory-detail.png') });
  }
  const paneHeightAfter = await pane.evaluate((node) => node.getBoundingClientRect().height);
  const longReportedHeight = Number(
    await page.locator('#root').getAttribute('data-reported-height'),
  );
  const mark = page.locator('[data-timeline-record]').first();
  const markColorBefore = await mark.evaluate((node) => getComputedStyle(node).backgroundColor);
  await mark.hover();
  const markColorAfter = await mark.evaluate(async (node) => {
    await Promise.all(node.getAnimations().map(async (animation) => animation.finished));
    return getComputedStyle(node).backgroundColor;
  });
  const measured = await page.evaluate(() => {
    const query = (selector: string) => {
      const node = document.querySelector<HTMLElement>(selector);
      if (node === null) {
        throw new Error(`找不到 ${selector}`);
      }
      return node;
    };
    const rootNode = query('#root');
    const primary = query('[data-trajectory-pane] > div');
    const ledger = query('[data-trajectory-ledger]');
    const detail = query('[data-trajectory-detail]');
    const detailBody = detail.querySelector<HTMLElement>('[role="tabpanel"]');
    const mode = query('[aria-label="轨迹排列方式"]');
    const timeline = query('[aria-label="轨迹概览"]');
    const record = ledger.querySelector<HTMLElement>('button');
    if (detailBody === null || record === null) {
      throw new Error('详情或账本条目没有渲染');
    }
    const primaryLeft = primary.getBoundingClientRect().left;
    const detailStart = detailBody.scrollTop;
    ledger.scrollTop = ledger.scrollHeight;
    const ledgerScrolled = ledger.scrollTop;
    const detailStayed = detailBody.scrollTop;
    detailBody.scrollTop = detailBody.scrollHeight;
    return {
      rootScrollable: rootNode.scrollHeight - rootNode.clientHeight,
      ledgerScrollable: ledger.scrollHeight - ledger.clientHeight,
      detailScrollable: detailBody.scrollHeight - detailBody.clientHeight,
      ledgerScrolled,
      detailStayed: Math.abs(detailStayed - detailStart),
      detailScrolled: detailBody.scrollTop,
      ledgerStayed: Math.abs(ledger.scrollTop - ledgerScrolled),
      leftOffsets: [mode, timeline, record].map(
        (node) => node.getBoundingClientRect().left - primaryLeft,
      ),
    };
  });
  const shortPage = await browser.newPage({ viewport });
  await shortPage.goto(`${origin}test/trajectory-layout.html?short=true`);
  const shortLedger = shortPage.locator('[data-trajectory-ledger]');
  await shortLedger.waitFor();
  if (shots !== undefined) {
    await shortPage.screenshot({ path: path.join(shots, 'implementation-trajectory-short.png') });
  }
  const shortGeometry = await shortLedger.evaluate((node) => {
    const canvas = node.firstElementChild;
    if (!(canvas instanceof HTMLElement)) {
      throw new Error('短账本缺少画布');
    }
    return {
      shortCanvasHeight: canvas.getBoundingClientRect().height,
      shortViewportHeight: node.getBoundingClientRect().height,
      shortReportedHeight: Number(
        document.querySelector('#root')?.getAttribute('data-reported-height'),
      ),
    };
  });
  await shortPage.close();
  geometry = {
    ...measured,
    ...shortGeometry,
    paneHeightBefore,
    paneHeightAfter,
    longReportedHeight,
    markColorBefore,
    markColorAfter,
  };
}, 30_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('轨迹插件独立界面布局', () => {
  it('详情打开前后保持同一高度，根容器不滚动', () => {
    expect(Math.abs(geometry.paneHeightAfter - geometry.paneHeightBefore)).toBeLessThan(1);
    expect(geometry.rootScrollable).toBe(0);
  });

  it('账本与详情各自滚动且互不影响', () => {
    expect(geometry.ledgerScrollable).toBeGreaterThan(0);
    expect(geometry.detailScrollable).toBeGreaterThan(0);
    expect(geometry.ledgerScrolled).toBeGreaterThan(0);
    expect(geometry.detailScrolled).toBeGreaterThan(0);
    expect([geometry.detailStayed, geometry.ledgerStayed]).toEqual([0, 0]);
  });

  it('短账本只保留真实条目高度，但仍申请稳定的弹窗阅读高度', () => {
    expect(geometry.shortCanvasHeight).toBeLessThan(geometry.shortViewportHeight);
    expect(geometry.shortReportedHeight).toBeGreaterThanOrEqual(680);
    expect(geometry.shortReportedHeight).toBe(geometry.longReportedHeight);
    expect(geometry.markColorAfter).toBe(geometry.markColorBefore);
  });

  it('排列控件、时间线和账本条目沿紧凑左侧轴排列', () => {
    expect(Math.max(...geometry.leftOffsets)).toBeLessThanOrEqual(18);
  });

  it('窄窗口详情覆盖账本，正文在面板内滚动', async () => {
    const narrow = await browser.newPage({ viewport: { width: 680, height: 560 } });
    try {
      const origin = server.resolvedUrls?.local[0] ?? '';
      await narrow.goto(`${origin}test/trajectory-layout.html`);
      await narrow.locator('[data-trajectory-ledger] button').first().click();
      await narrow.getByRole('tab', { name: '内容' }).click();
      const measurements = await narrow.evaluate(() => {
        const root = document.querySelector<HTMLElement>('#root');
        const detail = document.querySelector<HTMLElement>('[data-trajectory-detail]');
        const body = detail?.querySelector<HTMLElement>('[role="tabpanel"]');
        if (!root || !detail || !body) {
          throw new Error('窄窗口详情未完整挂载');
        }
        body.scrollTop = 500;
        return {
          rootOverflow: root.scrollHeight - root.clientHeight,
          detailPosition: getComputedStyle(detail).position,
          bodyScrolled: body.scrollTop,
        };
      });
      expect(measurements.rootOverflow).toBe(0);
      expect(measurements.detailPosition).toBe('absolute');
      expect(measurements.bodyScrolled).toBeGreaterThan(0);
    } finally {
      await narrow.close();
    }
  });
});
