import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { PET_HOP_MS } from '@/features/conversation/ui/composer/pet-director.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

/*
 * 真实 Chromium + WebGL：动作链是否真的首尾相接、拖拽是否真的跟手、甩出去是否真的落地，
 * 只有在真实的帧循环里才看得到。
 */
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

/*
 * 两种内核都跑：桌面端是 WKWebView。macOS 的 WebKit 里 `screenY` 是翻转的，
 * 只跑 Chromium 时按 screenY 算拖拽位移的实现全绿，到了桌面端却上下颠倒。
 */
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

async function open(query: string, reducedMotion: 'reduce' | 'no-preference' = 'no-preference') {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, reducedMotion });
  await page.addInitScript(() => {
    const original = WebGLRenderingContext.prototype.drawArrays;
    Object.defineProperty(window, '__petDraws', { value: 0, writable: true });
    WebGLRenderingContext.prototype.drawArrays = function (...args) {
      (window as typeof window & { __petDraws: number }).__petDraws += 1;
      return original.apply(this, args);
    };
  });
  await page.goto(`${baseUrl}test/desktop-pet-webgl.html?${query}`);
  await expect
    .poll(() => page.locator('[data-pet-renderer="webgl"]').getAttribute('data-pet-ready'), {
      timeout: 15_000,
    })
    .toBe('true');
  return page;
}

const clipOf = (page: Page) => page.locator('[data-desktop-pet]').getAttribute('data-pet-clip');
const draws = (page: Page) =>
  page.evaluate(() => (window as typeof window & { __petDraws: number }).__petDraws);
const offsetOf = (page: Page) =>
  page.locator('[data-desktop-pet]').evaluate((node) => ({
    x: Number.parseFloat((node as HTMLElement).style.getPropertyValue('--pet-drag-x') || '0'),
    y: Number.parseFloat((node as HTMLElement).style.getPropertyValue('--pet-drag-y') || '0'),
  }));

async function petCenter(page: Page) {
  const box = await page.locator('[data-desktop-pet]').boundingBox();
  return { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
}

describe.each(ENGINES)('桌宠编排（真实浏览器 · %s）', (name, engine) => {
  beforeAll(async () => {
    browser = await engine.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('透明画布持续绘制待机片段，播完按动作链换下一段', async () => {
    // 朝向、待机、小动作（挥手）
    const page = await open('random=0.1,0.1,0.9,0.1');
    expect(await clipOf(page)).toBe('idle');
    const canvas = page.locator('[data-pet-renderer="webgl"]');
    expect(
      await canvas.evaluate((node) => getComputedStyle(node as HTMLElement).backgroundColor),
    ).toBe('rgba(0, 0, 0, 0)');
    const before = await draws(page);
    await page.waitForTimeout(1_000);
    // 待机按真实关键帧 4 FPS 换帧，而不是冻结在首帧；一帧只画一个角色，不做淡入叠画。
    const drawn = (await draws(page)) - before;
    expect(drawn).toBeGreaterThanOrEqual(3);
    expect(drawn).toBeLessThanOrEqual(6);
    await expect.poll(() => clipOf(page), { timeout: 5_000 }).toBe('wave');
    await page.close();
  });

  it('点击回应、拖拽跟手，快甩后落回地面', { timeout: 40_000 }, async () => {
    // 蔷薇女仆的跳跃素材真的离地，拎起时停在腾空帧。
    const page = await open('pet=rose-maid&random=0.1');
    const center = await petCenter(page);
    await page.mouse.click(center.x, center.y);
    expect(await clipOf(page)).toBe('wave');

    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.mouse.move(center.x - 60, center.y - 120, { steps: 8 });
    expect(await clipOf(page)).toBe('jump');
    await page.waitForTimeout(600);
    const held = await offsetOf(page);
    expect(held.x).toBeLessThan(-40);
    expect(held.y).toBeLessThan(-90);
    // 记录飞行轨迹：落点可能在撞墙反弹之后，只看终点说明不了甩出方向。
    await page.evaluate(() => {
      const pet = document.querySelector('[data-desktop-pet]') as HTMLElement;
      const path: number[] = [];
      Object.defineProperty(window, '__petPath', { value: path });
      const sample = () => {
        path.push(Number.parseFloat(pet.style.getPropertyValue('--pet-drag-x') || '0'));
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    // 约 80ms 内向左上快速甩出（真实手势有时间跨度，不是同一毫秒里的几次移动）
    for (let step = 1; step <= 8; step += 1) {
      await page.mouse.move(center.x - 60 - step * 30, center.y - 120 - step * 10);
      await page.waitForTimeout(10);
    }
    await page.mouse.up();
    // 落定后才播完拎起片段的后半段；落地瞬间的 y=0 可能只是一次弹跳。
    await expect.poll(() => clipOf(page), { timeout: 20_000 }).not.toBe('jump');
    expect((await offsetOf(page)).y).toBe(0);
    const flight = await page.evaluate(
      () => (window as typeof window & { __petPath: number[] }).__petPath,
    );
    expect(Math.min(...flight)).toBeLessThan(held.x - 150);
    await page.close();
  });

  it('跑步是原地动画：点两侧往那边跑，桌宠不移动、逐帧换腿', async () => {
    const page = await open('random=0.1');
    const box = await page.locator('[data-desktop-pet]').boundingBox();
    const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
    await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) * 0.1, y);
    expect(await clipOf(page)).toBe('run-left');
    const canvas = page.locator('[data-pet-renderer="webgl"]');
    const first = await canvas.screenshot();
    await page.waitForTimeout(250);
    expect(first.equals(await canvas.screenshot())).toBe(false);
    expect(await offsetOf(page)).toEqual({ x: 0, y: 0 });
    await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) * 0.9, y);
    expect(await clipOf(page)).toBe('run-right');
    await expect.poll(() => clipOf(page), { timeout: 8_000 }).toBe('idle');
    expect(await offsetOf(page)).toEqual({ x: 0, y: 0 });
    await page.close();
  });

  it('跳跃素材不离地的宠物点腿脚时真的腾空，不播被放大的跳跃帧', async () => {
    const page = await open('pet=mai-senpai&random=0.1');
    const box = await page.locator('[data-desktop-pet]').boundingBox();
    const lifts: number[] = [];
    await page.evaluate(() => {
      const visual = document.querySelector('[data-pet-renderer="webgl"]')?.parentElement;
      const seen: number[] = [];
      Object.defineProperty(window, '__petLift', { value: seen });
      const sample = () => {
        seen.push(Number.parseFloat(visual?.style.translate.split(' ')[1] ?? '0') || 0);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.mouse.click(
      (box?.x ?? 0) + (box?.width ?? 0) * 0.5,
      (box?.y ?? 0) + (box?.height ?? 0) * 0.9,
    );
    // 跳跃时长加一段余量再读，别与跳跃时长写成同一个字面量。
    await page.waitForTimeout(PET_HOP_MS + 250);
    lifts.push(
      ...(await page.evaluate(() => (window as typeof window & { __petLift: number[] }).__petLift)),
    );
    expect(Math.min(...lifts)).toBeLessThan(-10);
    expect(lifts[lifts.length - 1]).toBe(0);
    expect(await clipOf(page)).not.toBe('jump');
    await page.close();
  });

  it('任务运行中循环播放工作片段', async () => {
    const page = await open('phase=running&random=0.1');
    expect(await clipOf(page)).toBe('working');
    await page.waitForTimeout(3_000);
    expect(await clipOf(page)).toBe('working');
    await page.close();
  });

  it('减少动态效果时画面静止', async () => {
    const page = await open('random=0.1', 'reduce');
    const canvas = page.locator('[data-pet-renderer="webgl"]');
    const first = await canvas.screenshot();
    await page.waitForTimeout(800);
    expect(first.equals(await canvas.screenshot())).toBe(true);
    await page.close();
  });

  // 逐只遍历只在一种内核里跑：它守的是素材与纹理，不是内核差异。
  it.skipIf(name !== 'Chromium')(
    '全部内置宠物的待机片段都在 WebGL 中逐帧播放',
    async () => {
      for (const pet of BUILT_IN_ANIMATED_PETS) {
        const page = await open(`pet=${pet.id}&random=0.1`);
        const canvas = page.locator('[data-pet-renderer="webgl"]');
        const first = await canvas.screenshot();
        await page.waitForTimeout(700);
        expect(first.equals(await canvas.screenshot()), pet.id).toBe(false);
        await page.close();
      }
    },
    180_000,
  );

  it('独立窗口所有层都透明', async () => {
    const page = await browser.newPage({ viewport: { width: 248, height: 292 } });
    await page.goto(`${baseUrl}?surface=desktop-pet`);
    await expect
      .poll(() => page.locator('[data-standalone-pet]').count(), { timeout: 10_000 })
      .toBe(1);
    const surfaces = await page.evaluate(() =>
      ['html', 'body', '#root', '[data-standalone-pet]', '[data-pet-standalone]'].map(
        (selector) => {
          const style = getComputedStyle(document.querySelector(selector) as HTMLElement);
          return { selector, background: style.backgroundColor, shadow: style.boxShadow };
        },
      ),
    );
    expect(surfaces).toEqual(
      surfaces.map(({ selector }) => ({
        selector,
        background: 'rgba(0, 0, 0, 0)',
        shadow: 'none',
      })),
    );
    await page.close();
  });
});
