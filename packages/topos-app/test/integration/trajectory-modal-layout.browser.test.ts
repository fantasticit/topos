import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_ALIAS } from '@/../vitest.alias.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const VIEWPORT = { width: 1280, height: 620 };

interface Geometry {
  readonly modalHeightBefore: number;
  readonly modalHeightAfter: number;
  readonly outerScrollable: number;
  readonly ledgerScrollable: number;
  readonly detailScrollable: number;
  readonly ledgerScrolled: number;
  readonly detailStayed: number;
  readonly detailScrolled: number;
  readonly ledgerStayed: number;
  readonly headerMoved: number;
  readonly shortCanvasHeight: number;
  readonly shortViewportHeight: number;
  readonly leftOffsets: readonly number[];
  readonly markColorBefore: string;
  readonly markColorAfter: string;
}

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let geometry: Geometry;

const round = (value: number) => Math.round(value * 100) / 100;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    optimizeDeps: { entries: ['test/trajectory-modal-layout.html'] },
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: VIEWPORT });
  page.setDefaultTimeout(10_000);
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/trajectory-modal-layout.html`);
  const modal = page.locator('.ant-modal-container');
  await modal.waitFor();
  await page.waitForFunction(() => {
    const node = document.querySelector<HTMLElement>('.ant-modal-container');
    return node !== null && Math.abs(node.getBoundingClientRect().height - node.offsetHeight) < 1;
  });
  const modalHeightBefore = await modal.evaluate((node) => node.getBoundingClientRect().height);
  await page.locator('[data-trajectory-ledger] button').first().click();
  await page.locator('[data-trajectory-detail]').waitFor();
  await page.waitForFunction(() => {
    const node = document.querySelector<HTMLElement>('[data-trajectory-detail]');
    return node !== null && Math.abs(node.getBoundingClientRect().width - node.offsetWidth) < 1;
  });
  await page.getByRole('tab', { name: '内容' }).click();
  const modalHeightAfter = await modal.evaluate((node) => node.getBoundingClientRect().height);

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
    const body = query('.ant-modal-body');
    const primary = query('[data-trajectory-pane] > div');
    const ledger = query('[data-trajectory-ledger]');
    const detail = query('[data-trajectory-detail]');
    const detailBody = detail.querySelector<HTMLElement>('[role="tabpanel"]');
    const header = query('.ant-modal-header');
    const mode = query('[aria-label="轨迹排列方式"]');
    const timeline = query('[aria-label="轨迹概览"]');
    const record = ledger.querySelector<HTMLElement>('button');
    if (detailBody === null || record === null) {
      throw new Error('详情或账本条目没有渲染');
    }
    const primaryLeft = primary.getBoundingClientRect().left;
    const headerTop = header.getBoundingClientRect().top;
    const detailStart = detailBody.scrollTop;
    ledger.scrollTop = ledger.scrollHeight;
    const ledgerScrolled = ledger.scrollTop;
    const detailStayed = detailBody.scrollTop;
    detailBody.scrollTop = detailBody.scrollHeight;
    return {
      outerScrollable: body.scrollHeight - body.clientHeight,
      ledgerScrollable: ledger.scrollHeight - ledger.clientHeight,
      detailScrollable: detailBody.scrollHeight - detailBody.clientHeight,
      ledgerScrolled,
      detailStayed: Math.abs(detailStayed - detailStart),
      detailScrolled: detailBody.scrollTop,
      ledgerStayed: Math.abs(ledger.scrollTop - ledgerScrolled),
      headerMoved: Math.abs(header.getBoundingClientRect().top - headerTop),
      leftOffsets: [mode, timeline, record].map(
        (node) => node.getBoundingClientRect().left - primaryLeft,
      ),
    };
  });

  const shortPage = await browser.newPage({ viewport: VIEWPORT });
  await shortPage.goto(
    `${server.resolvedUrls?.local[0] ?? ''}test/trajectory-modal-layout.html?short=true`,
  );
  const shortLedger = shortPage.locator('[data-trajectory-ledger]');
  await shortLedger.waitFor();
  const shortGeometry = await shortLedger.evaluate((node) => {
    const canvas = node.firstElementChild;
    if (!(canvas instanceof HTMLElement)) {
      throw new Error('短账本缺少画布');
    }
    return {
      shortCanvasHeight: canvas.getBoundingClientRect().height,
      shortViewportHeight: node.getBoundingClientRect().height,
    };
  });
  await shortPage.close();

  geometry = {
    ...measured,
    ...shortGeometry,
    modalHeightBefore: round(modalHeightBefore),
    modalHeightAfter: round(modalHeightAfter),
    markColorBefore,
    markColorAfter,
  };
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('轨迹弹窗布局', () => {
  it('详情打开前后保持同一固定高度，外层正文不滚动', () => {
    expect(Math.abs(geometry.modalHeightAfter - geometry.modalHeightBefore)).toBeLessThan(1);
    expect(geometry.outerScrollable).toBe(0);
  });

  it('账本与详情各自滚动且互不影响', () => {
    expect(geometry.ledgerScrollable).toBeGreaterThan(0);
    expect(geometry.detailScrollable).toBeGreaterThan(0);
    expect(geometry.ledgerScrolled).toBeGreaterThan(0);
    expect(geometry.detailScrolled).toBeGreaterThan(0);
    expect([geometry.detailStayed, geometry.ledgerStayed, geometry.headerMoved]).toEqual([0, 0, 0]);
  });

  it('短账本画布只保留真实条目高度，不制造滚动空白', () => {
    expect(geometry.shortCanvasHeight).toBeLessThan(geometry.shortViewportHeight);
  });

  it('时间线标记指向后仍保留泳道底色', () => {
    expect(geometry.markColorAfter).toBe(geometry.markColorBefore);
  });

  it('排列控件、时间线和账本条目沿紧凑左侧轴排列', () => {
    expect(Math.max(...geometry.leftOffsets)).toBeLessThanOrEqual(18);
  });
});
