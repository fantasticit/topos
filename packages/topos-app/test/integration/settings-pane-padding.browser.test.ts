import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

async function open(width: number, cards: number, scheme: 'light' | 'dark'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 600 }, colorScheme: scheme });
  page.setDefaultTimeout(8_000);
  await page.goto(`${baseUrl}test/settings-pane-padding.html?cards=${cards}`, { timeout: 20_000 });
  await page.locator('[data-settings-scroll]').waitFor();
  return page;
}

/** 滚到底后：最后一张卡片底边到滚动区可视底边的距离，与滚动区自己声明的下内边距。 */
async function bottomGap(page: Page) {
  return page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-settings-scroll]');
    const last = [...document.querySelectorAll<HTMLElement>('[data-fixture-card]')].at(-1);
    if (scroll === null || last === undefined) {
      throw new Error('夹具缺少滚动区或卡片');
    }
    scroll.scrollTop = scroll.scrollHeight;
    return {
      gap: scroll.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom,
      padding: Number.parseFloat(getComputedStyle(scroll).paddingBottom),
      overflowX: scroll.scrollWidth - scroll.clientWidth,
    };
  });
}

describe('设置右栏的插件面板底部留白', () => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1000, 420]) {
      it(`内容长于视口时，滚到底留白等于滚动区的下内边距（${scheme} / ${width}px）`, async () => {
        const page = await open(width, 12, scheme);
        try {
          const { gap, padding, overflowX } = await bottomGap(page);
          expect(padding).toBeGreaterThan(0);
          // 卡片自带 12px 下外边距：留白 = 下内边距 + 外边距，一分不少。
          expect(Math.abs(gap - (padding + 12))).toBeLessThanOrEqual(1);
          expect(overflowX).toBe(0);
        } finally {
          await page.close();
        }
      });
    }
  }

  it('内容短于视口时不出现纵向滚动', async () => {
    const page = await open(1000, 2, 'light');
    try {
      const scroll = page.locator('[data-settings-scroll]');
      expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
        0,
      );
    } finally {
      await page.close();
    }
  });
});

/**
 * **iframe 版插件那一格要撑满滚动区的可用高度，不能退回 iframe 的缺省 150px。**
 *
 * 设置弹窗常驻（`RetainedSettingsSurfaces`）在滚动区与插件那一格之间多了一层保留层；它若只给
 * `min-height` 不传确定高度，`height: 100%` 的链条在它这里断掉，iframe 只剩 150px，表单下半截被裁掉
 * （用户截图：只剩三个标签，输入框与保存按钮都不见）。macOS 桌面端是 WebKit，两个引擎都量。
 */
describe('iframe 版插件那一格的高度', () => {
  for (const engine of ['chromium', 'webkit'] as const) {
    it(`撑满滚动区的可用高度（${engine}）`, async () => {
      const launched = engine === 'chromium' ? browser : await webkit.launch();
      const page = await launched.newPage({ viewport: { width: 900, height: 700 } });
      try {
        await page.goto(`${baseUrl}test/settings-pane-padding.html?mode=frame`, {
          timeout: 20_000,
        });
        const frame = page.locator('iframe[data-plugin-surface="fixture"]');
        await frame.waitFor();
        const sizes = await page.evaluate(() => {
          const scroll = document.querySelector<HTMLElement>('[data-settings-scroll]')!;
          const style = getComputedStyle(scroll);
          const available =
            scroll.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
          const iframe = document.querySelector<HTMLIFrameElement>('iframe[data-plugin-surface]')!;
          return { available, iframe: iframe.getBoundingClientRect().height };
        });

        expect(sizes.iframe).toBeGreaterThanOrEqual(sizes.available - 1);
        // 被保留但不显示的那一格不占版面：保留层的 `display: flex` 不许盖掉 `hidden`。
        expect(await page.locator('[data-fixture-hidden]').isVisible()).toBe(false);
      } finally {
        await page.close();
        if (engine === 'webkit') {
          await launched.close();
        }
      }
    }, 60_000);
  }
});
