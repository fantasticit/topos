/**
 * **浮层箭头在进场过程中不许挪窝。**
 *
 * 用户报的现象是「tooltip / popover 弹出后箭头明显重新定位一次」。这份用例用真引擎
 * 的几何来判定，因为「跳」这件事在 jsdom 里根本不存在——那里没有布局、没有动画时钟。
 *
 * ## 判据为什么是这两条
 *
 * 浮层根节点自己带着 antd 的 `zoom-big` / `slide-down` 进场动画，所以箭头的**绝对
 * 坐标在进场期间本来就会连续地挪**（根在缩放，挂在根里的箭头跟着走）。拿「首末两次
 * 坐标必须相等」当判据会把这条正常的连续位移一起判红，那是误报。
 *
 * 真正要判的是**不连续**：
 *
 *   1. 箭头自身的 `transform` 在整个进场期间必须是同一个值。箭头的落位靠 antd 给的
 *      `translateX(-50%) translateY(100%) rotate(180deg)`，一旦有别的动画往它身上写
 *      `transform`，这条落位就被整条顶掉，动画类名摘掉的那一帧再弹回来——那就是跳。
 *   2. 相邻帧之间箭头的位移不得超过一个阈值。根节点缩放带来的位移是每帧亚像素级的，
 *      而顶掉落位造成的回弹是一次十几像素的硬跳，两者差着一个数量级。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。同目录的 `overlay-motion.test.ts`
 * 用选择器匹配守同一件事，那一份才在日常门禁上。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** 根节点缩放带来的连续位移是亚像素级的；回弹是十几像素。阈值取在两者中间。 */
const MAX_STEP = 4;

interface Sample {
  readonly x: number;
  readonly y: number;
  readonly transform: string;
}

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function openPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.setDefaultTimeout(8_000);
  await page.goto(`${baseUrl}test/overlay-arrow.html`);
  await page.locator('[data-probe="tooltip"]').waitFor();
  return page;
}

/** 从浮层出现那一刻起逐帧采样，直到动画类名摘干净之后再多采几帧。 */
async function sampleArrow(page: Page, arrowSelector: string): Promise<readonly Sample[]> {
  await page.waitForSelector(arrowSelector);
  return page.evaluate(async (selector: string) => {
    const collected: { x: number; y: number; transform: string }[] = [];
    const deadline = performance.now() + 600;
    await new Promise<void>((resolve) => {
      const tick = (): void => {
        const arrow = document.querySelector(selector);
        if (arrow !== null) {
          const rect = arrow.getBoundingClientRect();
          collected.push({
            x: rect.x,
            y: rect.y,
            transform: getComputedStyle(arrow).transform,
          });
        }
        if (performance.now() < deadline) {
          requestAnimationFrame(tick);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
    return collected;
  }, arrowSelector);
}

function biggestStep(samples: readonly Sample[]): number {
  return samples.reduce((worst, sample, at) => {
    const previous = samples[at - 1];
    if (previous === undefined) {
      return worst;
    }
    return Math.max(worst, Math.abs(sample.x - previous.x), Math.abs(sample.y - previous.y));
  }, 0);
}

const CASES: readonly { readonly name: string; readonly probe: string; readonly kind: string }[] = [
  { name: '提示', probe: 'tooltip', kind: 'tooltip' },
  { name: '气泡', probe: 'popover', kind: 'popover' },
  { name: '菜单', probe: 'dropdown', kind: 'dropdown' },
];

describe('浮层箭头进场几何', () => {
  for (const one of CASES) {
    it(`${one.name}弹出时箭头不会重新定位一次`, async () => {
      const page = await openPage();
      try {
        const trigger = page.locator(`[data-probe="${one.probe}"]`);
        await trigger.hover();
        if (one.probe === 'dropdown') {
          await trigger.click();
        }
        const samples = await sampleArrow(page, `.ant-${one.kind} .ant-${one.kind}-arrow`);

        expect(samples.length).toBeGreaterThan(10);
        // 采到了动画结束之后的稳定段，否则「不跳」只是因为没采到那一跳。
        const last = samples.at(-1) as Sample;
        expect(await page.locator(`.ant-${one.kind}`).evaluate((el) => el.className)).not.toMatch(
          /-appear|-enter/,
        );
        expect(new Set(samples.map((sample) => sample.transform)).size).toBe(1);
        expect(biggestStep(samples)).toBeLessThan(MAX_STEP);
        expect(Number.isFinite(last.x)).toBe(true);
      } finally {
        await page.close();
      }
    });
  }
});
