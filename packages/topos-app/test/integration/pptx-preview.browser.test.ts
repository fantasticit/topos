import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

async function waitForDrawnSlide(
  page: import('playwright').Page,
  canvasSelector = '[data-testid="slide-canvas-wrap"] canvas',
): Promise<void> {
  await expect
    .poll(
      () =>
        page.locator(canvasSelector).evaluateAll((canvases) =>
          canvases.some((canvas) => {
            const context = (canvas as HTMLCanvasElement).getContext('2d');
            if (!context || context.canvas.width === 0 || context.canvas.height === 0) {
              return false;
            }
            const pixels = context.getImageData(
              0,
              0,
              context.canvas.width,
              context.canvas.height,
            ).data;
            const pixelCount = context.canvas.width * context.canvas.height;
            const step = Math.max(1, Math.floor(pixelCount / 4096));
            for (let pixel = 0; pixel < pixelCount; pixel += step) {
              const offset = pixel * 4;
              const red = pixels[offset] ?? 0;
              const green = pixels[offset + 1] ?? 0;
              const blue = pixels[offset + 2] ?? 0;
              const alpha = pixels[offset + 3] ?? 0;
              if (alpha > 0 && Math.max(red, green, blue) - Math.min(red, green, blue) > 40) {
                return true;
              }
            }
            return false;
          }),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
}

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it.each(['light', 'dark'] as const)(
  '隔离界面的本地资源策略下 %s 窄窗能绘制 PPTX',
  async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 720, height: 720 } });
    const diagnostics: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') {
        diagnostics.push(message.text());
      }
    });
    page.on('pageerror', (error) => diagnostics.push(error.message));
    try {
      await page.route('**/test/pptx-preview.html*', async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          headers: {
            ...response.headers(),
            'content-security-policy': [
              "default-src 'none'",
              // Vite 开发夹具的 React preamble 是内联脚本；生产界面由宿主 nonce 放行。
              "script-src 'self' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              "connect-src 'self' blob:",
              "img-src 'self' data: blob:",
              "font-src 'self' data: blob:",
              "worker-src 'none'",
            ].join('; '),
          },
        });
      });
      await page.goto(`${baseUrl}test/pptx-preview.html?scheme=${scheme}`);
      await page
        .locator('[data-preview-pptx-state="ready"]')
        .waitFor({ timeout: 15_000 })
        .catch(() => {
          throw new Error(`阅读器未就绪：${diagnostics.join(' | ')}`);
        });
      await waitForDrawnSlide(page);
    } finally {
      await page.close();
    }
  },
  90_000,
);

/**
 * **内嵌字体经 `blob:` 地址加载，字体来源不放行它，整份演示文稿就打不开。**
 *
 * SDK 把 `ppt/fonts/*.fntdata` 解出来之后包成 `blob:` 地址交给浏览器。桌面主窗口的
 * 策略曾经只放行 `'self' data:`：带内嵌字体的文件一律显示「未能显示」，而不带内嵌字体的
 * 文件照常——上面那条用例的夹具恰好没有内嵌字体，策略也是手写的一份，于是一直是绿的。
 * 主窗口策略本身由 `topos-desktop` 的 `font-src-csp.test.ts` 守着；这一条守的是
 * 「为什么它必须放行 `blob:`」：SDK 哪天改用别的方式加载字体，否例会先红，提醒回头收紧。
 */
it.each([
  ["'self' data: blob:", 'ready'],
  ["'self' data:", 'failed'],
] as const)(
  '字体来源为 %s 时带内嵌字体的 PPTX 结果为 %s',
  async (fontSources, expected) => {
    const page = await browser.newPage({ viewport: { width: 720, height: 720 } });
    try {
      await page.route('**/test/pptx-preview.html*', async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          headers: {
            ...response.headers(),
            'content-security-policy': [
              "default-src 'none'",
              // Vite 开发夹具的 React preamble 是内联脚本；生产界面由宿主 nonce 放行。
              "script-src 'self' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              "connect-src 'self' blob:",
              "img-src 'self' data: blob:",
              `font-src ${fontSources}`,
            ].join('; '),
          },
        });
      });
      await page.goto(`${baseUrl}test/pptx-preview.html?deck=embedded-font`);
      await expect
        .poll(
          () => page.locator('[data-preview-pptx-state]').getAttribute('data-preview-pptx-state'),
          { timeout: 60_000 },
        )
        .toBe(expected);
    } finally {
      await page.close();
    }
  },
  90_000,
);

it.each(['light', 'dark'] as const)(
  '真实 SDK 在 %s 模式完成 PPTX 导入并画出页面',
  async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.addInitScript(() => {
        const testDocument = document as Document & { testFullscreenElement?: Element | null };
        Object.defineProperty(document, 'fullscreenElement', {
          configurable: true,
          get: () => testDocument.testFullscreenElement ?? null,
        });
        Element.prototype.requestFullscreen = function requestFullscreen() {
          testDocument.testFullscreenElement = this;
          const marker = window.top?.document.documentElement ?? document.documentElement;
          marker.dataset.fullscreenRequest = 'true';
          marker.dataset.fullscreenTarget = this.getAttribute('data-testid') ?? '';
          document.dispatchEvent(new Event('fullscreenchange'));
          return Promise.resolve();
        };
        document.exitFullscreen = function exitFullscreen() {
          testDocument.testFullscreenElement = null;
          const marker = window.top?.document.documentElement ?? document.documentElement;
          marker.dataset.fullscreenExit = 'true';
          document.dispatchEvent(new Event('fullscreenchange'));
          return Promise.resolve();
        };
      });
      await page.goto(`${baseUrl}test/pptx-preview.html?scheme=${scheme}`);
      await page.locator('[data-preview-pptx-state="ready"]').waitFor({ timeout: 60_000 });
      expect(await page.locator('[data-testid="slide-canvas-wrap"]').count()).toBe(1);
      expect(await page.locator('[data-preview-pptx-mount="true"] canvas').count()).toBeGreaterThan(
        0,
      );
      await waitForDrawnSlide(page);
      await expect
        .poll(
          () =>
            page.locator('img[src^="blob:"]').evaluateAll(
              (images) =>
                images.filter((image) => {
                  const thumbnail = image as HTMLImageElement;
                  return thumbnail.complete && thumbnail.naturalWidth > 0;
                }).length,
            ),
          { timeout: 20_000 },
        )
        .toBe(2);
      expect(pageErrors).toEqual([]);
      if (process.env.TOPOS_CAPTURE_PPTX === '1') {
        await page.screenshot({
          path: path.resolve(
            root,
            `../../openspec/changes/topos-nslide-preview-sdk/assets/pptx-preview-sdk-qa-${scheme}.png`,
          ),
          fullPage: true,
        });
      }
      await page.getByRole('button', { name: '放映' }).first().click();
      await page.getByText('从头演示 (F5)', { exact: true }).click();
      await page.locator('[data-testid="player-view"]').waitFor();
      await page.locator('[data-testid="player-view"] canvas').waitFor();
      const enterFullscreen = page.getByRole('button', { name: '进入全屏' });
      const buttonRect = await enterFullscreen.boundingBox();
      expect(buttonRect?.width).toBeGreaterThanOrEqual(32);
      expect(buttonRect?.height).toBeGreaterThanOrEqual(32);
      await enterFullscreen.focus();
      expect(await enterFullscreen.evaluate((button) => document.activeElement === button)).toBe(
        true,
      );
      const focusOutline = await enterFullscreen.evaluate((button) => {
        const style = getComputedStyle(button);
        return { style: style.outlineStyle, width: style.outlineWidth };
      });
      expect(focusOutline.style).not.toBe('none');
      expect(Number.parseFloat(focusOutline.width)).toBeGreaterThan(0);
      await page.keyboard.press('Enter');
      expect(await page.locator('html').getAttribute('data-fullscreen-request')).toBe('true');
      expect(await page.locator('html').getAttribute('data-fullscreen-target')).toBe('player-view');
      await page.getByRole('button', { name: '退出全屏' }).click();
      expect(await page.locator('html').getAttribute('data-fullscreen-exit')).toBe('true');
    } finally {
      await page.close();
    }
  },
  90_000,
);

it('放映层使用 Chromium 原生全屏 API 进入并退出全屏', async () => {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  try {
    await page.goto(`${baseUrl}test/pptx-preview.html?scheme=light`);
    await page.locator('[data-preview-pptx-state="ready"]').waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: '放映' }).first().click();
    await page.getByText('从头演示 (F5)', { exact: true }).click();
    await page.locator('[data-testid="player-view"]').waitFor();
    const originalPreview = await page.locator('[data-preview-pptx-mount="true"]').elementHandle();
    const originalPlayer = await page.locator('[data-testid="player-view"]').elementHandle();
    const originalCanvases = await page
      .locator('[data-testid="player-view"] canvas')
      .elementHandles();
    expect(originalPreview).not.toBeNull();
    expect(originalPlayer).not.toBeNull();
    expect(originalCanvases.length).toBeGreaterThan(0);
    await page.getByRole('button', { name: '进入全屏' }).click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-testid')))
      .toBe('player-view');
    await page.getByRole('button', { name: '退出全屏' }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
    expect(await page.locator('[data-preview-pptx-mount="true"]').count()).toBe(1);
    expect(await page.locator('[data-testid="player-view"]').count()).toBe(1);
    expect(await page.locator('[data-testid="player-view"] canvas').count()).toBe(
      originalCanvases.length,
    );
    expect(
      await page.evaluate(
        ([preview, player, canvases]) =>
          document.querySelector('[data-preview-pptx-mount="true"]') === preview &&
          document.querySelector('[data-testid="player-view"]') === player &&
          [...document.querySelectorAll('[data-testid="player-view"] canvas')].every(
            (canvas, index) => canvas === canvases[index],
          ),
        [originalPreview, originalPlayer, originalCanvases] as const,
      ),
    ).toBe(true);
    await waitForDrawnSlide(page, '[data-testid="player-view"] canvas');
  } finally {
    await page.close();
  }
}, 90_000);

it('PPTX 在任务对话区占满正文边界，内嵌视口展开后保持稳定', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await page.goto(`${baseUrl}test/pptx-preview.html?surface=inline`);
    await page.locator('[data-inline-file="pptx"]').evaluate((element) => {
      const frameHeights: number[] = [];
      const root = globalThis as typeof globalThis & {
        previewHeightSamples?: Promise<number[]>;
      };
      root.previewHeightSamples = new Promise((resolve) => {
        const sample = (): void => {
          frameHeights.push(element.getBoundingClientRect().height);
          if (frameHeights.length === 30) {
            resolve(frameHeights);
          } else {
            requestAnimationFrame(sample);
          }
        };
        sample();
      });
    });
    await page.locator('[data-session-file-card="pptx"]').click();
    const expansionHeights = await page.evaluate(() => {
      const root = globalThis as typeof globalThis & {
        previewHeightSamples?: Promise<number[]>;
      };
      return root.previewHeightSamples;
    });
    expect(expansionHeights).toBeDefined();
    expect(
      new Set(expansionHeights!.map((height) => Math.round(height * 2) / 2)).size,
    ).toBeLessThanOrEqual(2);
    const inlinePreview = page.locator('[data-preview-pptx-state="ready"]');
    await inlinePreview.waitFor({ timeout: 60_000 });
    const [inlineRect, inlineBodyRect] = await Promise.all([
      inlinePreview.boundingBox(),
      page.locator('[data-inline-file-body="true"]').boundingBox(),
    ]);
    expect(inlineRect?.x).toBe(inlineBodyRect?.x);
    expect(inlineRect?.width).toBe(inlineBodyRect?.width);
    expect(Math.abs((inlineRect?.height ?? 0) - (inlineBodyRect?.height ?? 0))).toBeLessThanOrEqual(
      1,
    );
    const heights = await page.locator('[data-inline-file="pptx"]').evaluate(async (element) => {
      const samples: number[] = [];
      for (let frame = 0; frame < 30; frame += 1) {
        await new Promise(requestAnimationFrame);
        samples.push(element.getBoundingClientRect().height);
      }
      return samples;
    });
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(0.5);
  } finally {
    await page.close();
  }
}, 120_000);
