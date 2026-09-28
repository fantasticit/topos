import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

/*
 * jsdom 算不出层叠后的样式：点亮后光效是否真的可见、是否在宠物本体之后、两类图层是否都在
 * 播放，只能在真实浏览器里读计算样式确认。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

interface AuraStyle {
  readonly state: string | null;
  readonly opacity: number;
  readonly zIndex: number;
  readonly spriteZIndex: number;
  readonly playStates: readonly string[];
  readonly haloAnimation: string;
  readonly haloOpacity: number;
  readonly particleDelays: readonly string[];
  readonly particleDisplay: string;
}

const auraStyle = (page: Page) =>
  page.evaluate((): AuraStyle => {
    const aura = document.querySelector('[data-pet-aura]') as HTMLElement;
    const halo = aura.querySelector('[data-pet-aura-layer="halo"]') as HTMLElement;
    const particles = Array.from(aura.querySelectorAll('[data-pet-aura-layer="particles"]'));
    const sprite = (document.querySelector('[data-pet-renderer="webgl"]') as HTMLElement)
      .parentElement as HTMLElement;
    return {
      state: aura.getAttribute('data-pet-aura'),
      opacity: Number(getComputedStyle(aura).opacity),
      zIndex: Number(getComputedStyle(aura).zIndex),
      spriteZIndex: Number(getComputedStyle(sprite).zIndex),
      playStates: [halo, ...particles].map((layer) => getComputedStyle(layer).animationPlayState),
      haloAnimation: getComputedStyle(halo).animationName,
      haloOpacity: Number(getComputedStyle(halo).opacity),
      particleDelays: particles.map((layer) => getComputedStyle(layer).animationDelay),
      particleDisplay: getComputedStyle(particles[0] as HTMLElement).display,
    };
  });

async function openPreview(reducedMotion: 'reduce' | 'no-preference') {
  const page = await browser.newPage({ viewport: { width: 480, height: 400 } });
  await page.emulateMedia({ reducedMotion });
  await page.goto(`${baseUrl}test/pet-theme-aura-preview.html`);
  await page.locator('[data-pet-aura="on"]').waitFor({ state: 'attached' });
  return page;
}

it('任务运行时光效真正可见、位于宠物本体之后，光晕与两份粒子都在播放', async () => {
  const page = await openPreview('no-preference');
  try {
    await expect.poll(async () => (await auraStyle(page)).opacity).toBe(1);
    const lit = await auraStyle(page);
    expect(lit.zIndex).toBeLessThan(lit.spriteZIndex);
    expect(lit.playStates).toEqual(['running', 'running', 'running']);
    // 两份粒子错开半周期，否则同相叠放失去连续上浮。
    expect(new Set(lit.particleDelays).size).toBe(2);
  } finally {
    await page.close();
  }
});

it('回到空闲时动画冻结在当前帧并淡出到不可见', async () => {
  const page = await openPreview('no-preference');
  try {
    await expect.poll(async () => (await auraStyle(page)).opacity).toBe(1);
    await page.locator('[data-toggle-phase]').click();
    await expect.poll(async () => (await auraStyle(page)).opacity).toBe(0);
    const unlit = await auraStyle(page);
    expect(unlit.state).toBe('off');
    expect(unlit.playStates).toEqual(['paused', 'paused', 'paused']);
  } finally {
    await page.close();
  }
});

it('减少动态效果时只留不透明度 0.8 的静态光晕，不显示粒子', async () => {
  const page = await openPreview('reduce');
  try {
    const still = await auraStyle(page);
    expect(still.opacity).toBe(1);
    expect(still.haloAnimation).toBe('none');
    expect(still.haloOpacity).toBeCloseTo(0.8);
    expect(still.particleDisplay).toBe('none');
  } finally {
    await page.close();
  }
});
