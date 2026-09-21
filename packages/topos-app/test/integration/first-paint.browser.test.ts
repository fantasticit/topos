/**
 * **首帧与稳定态必须是同一档配色。**
 *
 * 闪白是时序问题，静态截图证不了它：要证的是"第一帧到最后一帧之间，根节点的底色
 * 一共换过几次"。所以这一组在真 Chromium 里按帧连拍，读的是 `getComputedStyle`
 * 吐回来的那个值。
 *
 * **不断言它是哪个颜色**——断言的是"首帧那一档与稳定下来之后那一档相同"，以及
 * 缓存缺失时仍然画得出来。颜色值随主题走，这条不变式不随。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。主配置排掉了 `*.browser.test.ts`。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { FIRST_PAINT_KEY } from '@/app/bootstrap/first-paint.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

interface Sample {
  readonly bg: string;
  readonly scheme: string;
  readonly surfaces: number;
  /** 外壳画出来了没有。**预涂脚本在 React 之前就写好了配色档**，所以"配色非空"分不出这件事。 */
  readonly shell: boolean;
}

declare global {
  interface Window {
    __firstPaintSamples?: Sample[];
  }
}

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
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

/** 从文档最初那一刻起按帧连拍，取根节点的底色、配色档与插件入口数。 */
async function record(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const samples: Sample[] = [];
    window.__firstPaintSamples = samples;
    const read = (): void => {
      // 文档刚建起来的那一刻根元素可能还不在：漏一帧无所谓，抛出去整份录制就没了。
      const el = document.documentElement as HTMLElement | null;
      if (el !== null) {
        samples.push({
          bg: getComputedStyle(el).backgroundColor,
          scheme: el.dataset.scheme ?? '',
          surfaces: document.querySelectorAll('[data-nav-route]').length,
          shell: document.querySelector('[data-sidebar]') !== null,
        });
      }
      requestAnimationFrame(read);
    };
    read();
  });
}

async function seed(context: BrowserContext, key: string, value: string): Promise<void> {
  await context.addInitScript(
    ([storageKey, stored]) => {
      try {
        localStorage.setItem(storageKey as string, stored as string);
      } catch {
        // 存储关着时这一页照样要能开，与产品代码同一条退路。
      }
    },
    [key, value],
  );
}

/** 跑一遍启动，回收所有帧。第一帧是"样式刚生效"那一刻，最后一帧是稳定态。 */
async function startup(stored: string | undefined): Promise<readonly Sample[]> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    await record(context);
    if (stored !== undefined) {
      await seed(context, FIRST_PAINT_KEY, stored);
    }
    const page = await context.newPage();
    await page.goto(`${baseUrl}test/first-paint-preview.html?delay=250`, { waitUntil: 'commit' });
    // 轮询等稳定态：固定墙钟 sleep 不算等待。
    await page.waitForFunction(
      () => (window.__firstPaintSamples ?? []).some((one) => one.surfaces >= 3),
      undefined,
      { timeout: 30_000, polling: 'raf' },
    );
    const samples = await page.evaluate(() => window.__firstPaintSamples ?? []);
    return samples.filter((one) => one.bg !== '' && one.bg !== 'rgba(0, 0, 0, 0)');
  } finally {
    await context.close();
  }
}

it('上一次是暗色：有底色的第一帧就已经是稳定态那一档，中间没有第二种底', async () => {
  const samples = await startup(JSON.stringify({ scheme: 'dark', surfaces: ['wiki'] }));
  expect(samples.length).toBeGreaterThan(0);
  const settled = samples[samples.length - 1];
  expect(samples[0]?.bg).toBe(settled?.bg);
  expect(new Set(samples.map((one) => one.bg)).size).toBe(1);
}, 60_000);

it('缓存缺失时不白屏也不报错，只是退回今天的行为：底色换过一次', async () => {
  const samples = await startup(undefined);
  expect(samples.length).toBeGreaterThan(0);
  expect(new Set(samples.map((one) => one.bg)).size).toBe(2);
}, 60_000);

it('缓存损坏与缓存缺失走同一条退路', async () => {
  const samples = await startup('{这不是 JSON');
  expect(samples.length).toBeGreaterThan(0);
  expect(new Set(samples.map((one) => one.bg)).size).toBe(2);
}, 60_000);

it('上一次亮着的插件入口，第一帧就在，且与稳定态一样多', async () => {
  const samples = await startup(
    JSON.stringify({ scheme: 'dark', surfaces: ['agent-collaboration', 'wiki', 'automation'] }),
  );
  const painted = samples.filter((one) => one.shell);
  expect(painted[0]?.surfaces).toBe(3);
  expect(painted[painted.length - 1]?.surfaces).toBe(3);
}, 60_000);

it('默认主题的真实合成链让主内容与输入坞独立采样同一层窗口底', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(`${baseUrl}test/first-paint-preview.html?delay=0&scheme=dark`);
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.glassMode !== undefined &&
        document.querySelector('[data-glass-substrate]') !== null &&
        document.querySelector("[data-glass-surface='composer']") !== null,
      undefined,
      { timeout: 30_000, polling: 'raf' },
    );

    const measured = await page.evaluate(() => {
      const substrate = document.querySelector('[data-glass-substrate]') as HTMLElement;
      const workspace = document.querySelector("[data-glass-surface='workspace']") as HTMLElement;
      const main = workspace.querySelector('[data-main]') as HTMLElement;
      const composer = document.querySelector("[data-glass-surface='composer']") as HTMLElement;
      const before = getComputedStyle(workspace, '::before');
      const defaultState = {
        substrate: getComputedStyle(substrate).display,
        workspaceFilter: getComputedStyle(workspace).backdropFilter,
        materialFilter: before.backdropFilter,
        mainBackground: getComputedStyle(main).backgroundColor,
        composerFilter: getComputedStyle(composer).backdropFilter,
      };
      document.documentElement.dataset.bgImage = 'on';
      const wallpaperSubstrate = getComputedStyle(substrate).display;
      delete document.documentElement.dataset.bgImage;
      document.documentElement.dataset.glassMode = 'opaque';
      const opaqueState = {
        substrate: getComputedStyle(substrate).display,
        materialContent: getComputedStyle(workspace, '::before').content,
      };
      return { defaultState, wallpaperSubstrate, opaqueState };
    });

    expect(measured.defaultState.substrate).not.toBe('none');
    expect(measured.defaultState.workspaceFilter).toBe('none');
    expect(measured.defaultState.materialFilter).not.toBe('none');
    expect(measured.defaultState.mainBackground).toBe('rgba(0, 0, 0, 0)');
    expect(measured.defaultState.composerFilter).not.toBe('none');
    expect(measured.wallpaperSubstrate).toBe('none');
    expect(measured.opaqueState.substrate).toBe('none');
    expect(measured.opaqueState.materialContent).toBe('none');
  } finally {
    await page.close();
  }
}, 60_000);
