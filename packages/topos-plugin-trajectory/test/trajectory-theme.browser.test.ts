// @vitest-environment node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, webkit, type Browser, type Page } from 'playwright';
import { createServer, type PluginOption, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { embeddedSurfaceBuild } from '../../../tools/vite-embedded-surface.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AA = 4.5;

type Scheme = 'light' | 'dark';

interface Reading {
  readonly runTitleContrast: number;
  readonly recordBodyContrast: number;
  readonly laneLabelContrast: number;
  readonly dialogLuminance: number;
  readonly controlLuminance: readonly number[];
}

let server: ViteDevServer;
let browser: Browser;

/** 在页面里取「文字与其实际背景」的对比度：沿祖先逐层合成背景，不依赖任何具体色值。 */
async function read(page: Page, url: string): Promise<Reading> {
  await page.goto(url);
  await page.locator('[data-trajectory-ledger] button').first().waitFor();
  return measure(page);
}

async function measure(page: Page): Promise<Reading> {
  return page.evaluate(() => {
    const channels = (value: string): [number, number, number, number] => {
      const match = value.match(/-?[\d.]+/gu)?.map(Number) ?? [0, 0, 0, 0];
      const scale = value.startsWith('color(') ? 255 : 1;
      return [
        (match[0] ?? 0) * scale,
        (match[1] ?? 0) * scale,
        (match[2] ?? 0) * scale,
        match[3] ?? 1,
      ];
    };
    const over = (top: number[], below: number[]): [number, number, number, number] => {
      const alpha = top[3] ?? 1;
      return [
        (top[0] ?? 0) * alpha + (below[0] ?? 0) * (1 - alpha),
        (top[1] ?? 0) * alpha + (below[1] ?? 0) * (1 - alpha),
        (top[2] ?? 0) * alpha + (below[2] ?? 0) * (1 - alpha),
        1,
      ];
    };
    const backgroundOf = (node: Element | null): [number, number, number, number] => {
      const chain: Element[] = [];
      for (let cursor = node; cursor !== null; cursor = cursor.parentElement) {
        chain.push(cursor);
      }
      let result: [number, number, number, number] = [255, 255, 255, 1];
      for (const element of chain.reverse()) {
        result = over(channels(getComputedStyle(element).backgroundColor), result);
      }
      return result;
    };
    const luminance = (rgb: number[]): number => {
      const [r, g, b] = rgb.slice(0, 3).map((value) => {
        const unit = value / 255;
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const contrast = (node: Element | null, name: string): number => {
      if (node === null) {
        throw new Error(`找不到要度量的节点：${name}`);
      }
      const background = backgroundOf(node);
      const foreground = over(channels(getComputedStyle(node).color), background);
      const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
    };
    const query = (selector: string) => document.querySelector(selector);
    const row = query('[data-trajectory-ledger] [data-lane]');
    const cells = row === null ? [] : [...row.children];
    return {
      runTitleContrast: contrast(query('[data-run-status] strong'), '运行标题'),
      recordBodyContrast: contrast(cells[1] ?? null, '记录正文'),
      laneLabelContrast: contrast(cells[0] ?? null, '泳道标签'),
      dialogLuminance: luminance(backgroundOf(query('#dialog'))),
      controlLuminance: [
        query('[aria-label="轨迹排列方式"]'),
        query('input[aria-label="搜索轨迹"]')?.closest('label') ?? null,
      ].map((node) => luminance(backgroundOf(node))),
    };
  });
}

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    optimizeDeps: { entries: ['test/trajectory-theme.html'] },
    plugins: [...embeddedSurfaceBuild(root, 'src/surface/embedded.ts').plugins] as PluginOption[],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await webkit.launch().catch(async () => chromium.launch());
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const combinations: readonly { readonly system: Scheme; readonly app: Scheme }[] = [
  { system: 'dark', app: 'light' },
  { system: 'light', app: 'dark' },
];

describe('轨迹弹窗配色只跟应用明暗走（嵌入模式，宿主 token）', () => {
  for (const { system, app } of combinations) {
    it(`系统${system === 'dark' ? '暗' : '亮'}色、应用${app === 'dark' ? '暗' : '亮'}色：文字可读，控件与弹窗同档明暗`, async () => {
      const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
      try {
        await page.emulateMedia({ colorScheme: system });
        const origin = server.resolvedUrls?.local[0] ?? '';
        const reading = await read(page, `${origin}test/trajectory-theme.html?app=${app}`);
        expect(
          {
            runTitle: reading.runTitleContrast >= AA,
            recordBody: reading.recordBodyContrast >= AA,
            laneLabel: reading.laneLabelContrast >= AA,
          },
          JSON.stringify(reading),
        ).toEqual({ runTitle: true, recordBody: true, laneLabel: true });
        const dialogIsDark = reading.dialogLuminance < 0.18;
        for (const luminance of reading.controlLuminance) {
          expect(luminance < 0.18).toBe(dialogIsDark);
        }
      } finally {
        await page.close();
      }
    }, 90_000);
  }

  it('页面打开期间应用切换明暗，文字仍然可读', async () => {
    const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
    try {
      await page.emulateMedia({ colorScheme: 'dark' });
      const origin = server.resolvedUrls?.local[0] ?? '';
      await read(page, `${origin}test/trajectory-theme.html?app=light`);
      for (const next of ['dark', 'light'] as const) {
        await page.evaluate((scheme) => {
          document.documentElement.dataset['scheme'] = scheme;
        }, next);
        await expect
          .poll(async () => {
            const reading = await measure(page);
            return Math.min(
              reading.runTitleContrast,
              reading.recordBodyContrast,
              reading.laneLabelContrast,
            );
          })
          .toBeGreaterThanOrEqual(AA);
        /* 组件库自己的悬停底色走 JS 主题：它必须跟着应用换档，亮底上是深色叠层、暗底上是浅色叠层。 */
        const hovered = page.getByRole('button', { name: '时间' });
        await hovered.hover();
        await expect
          .poll(async () =>
            hovered.evaluate((node) => {
              const [red] = getComputedStyle(node).backgroundColor.match(/[\d.]+/gu) ?? ['0'];
              return Number(red) > 128 ? 'dark' : 'light';
            }),
          )
          .toBe(next);
      }
    } finally {
      await page.close();
    }
  }, 90_000);
});
