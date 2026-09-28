import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

/*
 * 视频桌宠在真实内核里的行为：Chromium 播 VP9-alpha webm，WebKit（桌面端 WKWebView 同内核）播 HEVC-alpha mov。
 * 页面背景是洋红色：截图里身体两侧透得出洋红，才说明 alpha 真的生效。
 */
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

const ENGINES: readonly (readonly [string, BrowserType])[] = [
  ['Chromium', chromium],
  ['WebKit', webkit],
];

beforeAll(async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
}, 60_000);

afterAll(async () => {
  await server?.close();
});

async function open(query = '') {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`${baseUrl}test/desktop-pet-video.html?${query}`);
  await expect
    .poll(() => page.locator('[data-desktop-pet]').getAttribute('data-pet-engine'), {
      timeout: 15_000,
    })
    .toBe('video');
  await expect.poll(() => frontReady(page), { timeout: 15_000 }).toBe(true);
  return page;
}

const clipOf = (page: Page) => page.locator('[data-desktop-pet]').getAttribute('data-pet-clip');
const frontReady = (page: Page) =>
  page.evaluate(() => {
    const front = document.querySelector<HTMLVideoElement>('video[data-pet-front="true"]');
    return front !== null && front.readyState >= 2;
  });
const frontVideo = (page: Page) =>
  page.evaluate(() => {
    const front = document.querySelector<HTMLVideoElement>('video[data-pet-front="true"]');
    return {
      clip: front?.dataset.petClip,
      time: front?.currentTime ?? 0,
      src: front?.currentSrc ?? '',
    };
  });

/** 按钮中心一行像素：中间是身体，两侧应透出洋红背景。截图交回页面解码，不引入 PNG 解码依赖。 */
async function centerRow(page: Page) {
  const box = await page.locator('[data-desktop-pet]').boundingBox();
  const png = await page.screenshot({
    clip: {
      x: (box?.x ?? 0) - 40,
      y: (box?.y ?? 0) + (box?.height ?? 0) * 0.55,
      width: (box?.width ?? 0) + 80,
      height: 1,
    },
  });
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0);
    const magenta = (x: number) => {
      const [r = 0, g = 0, b = 0] = context.getImageData(x, 0, 1, 1).data;
      return r > 200 && g < 60 && b > 200;
    };
    return { edge: magenta(2), center: magenta(Math.floor(canvas.width / 2)) };
  }, png.toString('base64'));
}

describe.each(ENGINES)('视频桌宠（真实浏览器 · %s）', (name, engine) => {
  beforeAll(async () => {
    browser = await engine.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('按平台选编码并真实播放，透明区域透出背景', async () => {
    const page = await open();
    const first = await frontVideo(page);
    expect(first.src).toMatch(name === 'WebKit' ? /\.mov$/u : /\.webm$/u);
    await expect.poll(async () => (await frontVideo(page)).time).toBeGreaterThan(first.time);
    expect(await centerRow(page)).toEqual({ edge: true, center: false });
    await page.close();
  });

  it('片段播完双缓冲切到下一段，前台层交替', async () => {
    const page = await open();
    const layer = page.locator('video[data-pet-front="true"]');
    const firstHandle = await layer.elementHandle();
    await expect
      .poll(
        async () =>
          page.evaluate((node) => node?.getAttribute('data-pet-front') ?? null, firstHandle),
        { timeout: 6_000 },
      )
      .not.toBe('true');
    expect(await clipOf(page)).toBe('idle');
    await page.close();
  });

  it('点击播回应片段，拖拽播拎起片段', async () => {
    const page = await open();
    const box = await page.locator('[data-desktop-pet]').boundingBox();
    const x = (box?.x ?? 0) + (box?.width ?? 0) * 0.5;
    const y = (box?.y ?? 0) + (box?.height ?? 0) * 0.5;
    await page.mouse.click(x, y);
    expect(await clipOf(page)).toBe('click-joy');
    await expect.poll(async () => (await frontVideo(page)).clip).toBe('click-joy');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 40, y - 60, { steps: 6 });
    expect(await clipOf(page)).toBe('dragged');
    await page.mouse.up();
    await page.close();
  });

  it('输入框旁行走：首尾静止段原地，中段随播放时间平移，距离按视频舞台宽缩放', async () => {
    const page = await open('chain=move');
    expect(await clipOf(page)).toBe('walk');
    // 页面里逐帧记下（播放时间, 位移），首段行走播完为止。
    const samples = await page.evaluate(
      () =>
        new Promise<{ time: number; x: number }[]>((resolve) => {
          const button = document.querySelector<HTMLElement>('[data-desktop-pet]');
          const video = document.querySelector<HTMLVideoElement>('video[data-pet-front="true"]');
          const out: { time: number; x: number }[] = [];
          const tick = () => {
            const x = Number.parseFloat(button?.style.getPropertyValue('--pet-drag-x') || '0');
            out.push({ time: video?.currentTime ?? 0, x });
            if (video?.ended === true || out.length > 600) {
              resolve(out);
              return;
            }
            requestAnimationFrame(tick);
          };
          tick();
        }),
    );
    const stageWidth = await page
      .locator('[data-desktop-pet] > span[aria-hidden] video')
      .first()
      .evaluate((node) => (node.parentElement as HTMLElement).getBoundingClientRect().width);
    const final = samples[samples.length - 1]?.x ?? 0;
    // 夹具：leadSec = tailSec = 0.5，片长 3 秒，距离 200–300（基准舞台宽 462）。
    expect(samples.filter((one) => one.time < 0.4).every((one) => one.x === 0)).toBe(true);
    expect(samples.filter((one) => one.time > 2.6).every((one) => one.x === final)).toBe(true);
    expect(Math.abs(final)).toBeGreaterThanOrEqual((200 * stageWidth) / 462 - 1);
    expect(Math.abs(final)).toBeLessThanOrEqual((300 * stageWidth) / 462 + 1);
    await page.close();
  });

  it('任务运行中循环播放工作片段', async () => {
    const page = await open('phase=running');
    expect(await clipOf(page)).toBe('status-working');
    // 循环片段：前台元素自带 loop，播过片尾会绕回开头而不是切到别的片段。
    await expect.poll(async () => (await frontVideo(page)).clip).toBe('status-working');
    const looping = await page.evaluate(
      () => document.querySelector<HTMLVideoElement>('video[data-pet-front="true"]')?.loop,
    );
    expect(looping).toBe(true);
    await page.close();
  });
});
