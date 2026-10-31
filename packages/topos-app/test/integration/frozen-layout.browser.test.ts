/**
 * 断连冻结按布局区分说明位置（change topos-plugin-surface-retention，UX S3b）的真浏览器验收：
 * 页面型界面出一条说明，窄窗 390 px 下换行不溢出；输入框上方扩展、框内那一行与工具条浮层只冻结，
 * 尺寸与位置都不变，输入框一侧不出任何说明条；浮层开着时断连仍保持打开。chromium + webkit。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** 轮询上限（不是等待时长）：WebKit 冷启动开发服务器的首屏比 Chromium 慢。 */
const POLL = { timeout: 15_000 } as const;

let server: ViteDevServer;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    // 插件界面跑在 sandbox iframe 里（不透明来源），取资源要放开跨源。
    server: { host: '127.0.0.1', port: 0, fs: { strict: false }, cors: { origin: '*' } },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
});

afterAll(async () => {
  await server?.close();
});

const engines: readonly [string, BrowserType][] = [
  ['chromium', chromium],
  ['webkit', webkit],
];

type Box = { x: number; y: number; width: number; height: number };

/** 非页面型那几块的版面：断连前后逐项比。 */
async function boxesOf(page: Page): Promise<Record<string, Box | null>> {
  const of = (selector: string) => page.locator(selector).boundingBox();
  return {
    band: await of('[data-plugin-composer-addon="band"]'),
    bandFrame: await of('iframe[data-plugin-surface="band"]'),
    aboveFrame: await of('iframe[data-plugin-surface="above"]'),
    meterFrame: await of('iframe[data-plugin-surface="meter"]'),
    input: await of('[data-fixture-input]'),
  };
}

for (const [name, engine] of engines) {
  describe(`断连冻结按布局区分说明位置（${name}）`, () => {
    let browser: Browser;

    beforeAll(async () => {
      browser = await engine.launch();
    });
    afterAll(async () => {
      await browser?.close();
    });

    it.each([720, 390])('宽 %i：只有页面型出说明条，小槽位只冻结、尺寸位置不变', async (width) => {
      const page = await browser.newPage({ viewport: { width, height: 720 } });
      try {
        page.on('pageerror', (error) => console.error(error));
        await page.goto(`${baseUrl}test/frozen-layout.html`, { timeout: 20_000 });
        const band = page.locator('[data-plugin-composer-addon="band"]');
        // 框内那一行按界面上报的 40 px 定高：上报已落地，界面已就绪。
        await expect.poll(async () => (await band.boundingBox())?.height, POLL).toBe(40);
        await page.locator('[data-composer-addon-trigger="meter"]').click();
        const popover = page.locator('[data-composer-popover="meter"]');
        await popover.waitFor({ state: 'visible' });
        // 浮层弹出有进场动画：等进场类名摘掉、页面上没有在跑的动画再量，量的是静止版面。
        await expect
          .poll(
            () =>
              popover.evaluate(
                (element) =>
                  /-(enter|appear)/u.test(element.closest('.ant-popover')?.className ?? '') ||
                  document.getAnimations().some((one) => one.playState === 'running'),
              ),
            POLL,
          )
          .toBe(false);
        await page.locator('iframe[data-plugin-surface="page"]').waitFor();
        const before = await boxesOf(page);

        await page.evaluate(() => window.frozenLayout?.disconnect());
        const notice = page.locator('[data-surface-state="disconnected"]');
        await notice.first().waitFor();

        expect(await notice.count()).toBe(1);
        expect(await page.locator('[data-fixture-page] [data-surface-state]').count()).toBe(1);
        expect(await page.locator('[data-fixture-composer] [data-surface-state]').count()).toBe(0);
        expect(await boxesOf(page)).toEqual(before);
        expect(await popover.isVisible()).toBe(true);
        for (const id of ['band', 'above', 'meter', 'page']) {
          const frame = page.locator(`iframe[data-plugin-surface="${id}"]`);
          expect(await frame.evaluate((element) => element.hasAttribute('inert'))).toBe(true);
        }
        // 页面型说明条在窄窗下换行不溢出：自身不横向滚动，右缘不出视口，整页没有横向滚动。
        const overflow = await notice.evaluate((element) => ({
          inner: element.scrollWidth - element.clientWidth,
          right: element.getBoundingClientRect().right,
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }));
        expect(overflow.inner).toBeLessThanOrEqual(0);
        expect(overflow.right).toBeLessThanOrEqual(width);
        expect(overflow.page).toBeLessThanOrEqual(0);
      } finally {
        await page.close();
      }
    });
  });
}
