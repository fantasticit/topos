import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface HoverFrame {
  readonly card: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly grid: { readonly scrollWidth: number; readonly scrollHeight: number };
  readonly overflowEffect: string;
}

async function hoverFrameOf(page: Page, id: string): Promise<HoverFrame> {
  return page.locator(`[data-theme-option="${id}"]`).evaluate((option) => {
    const card = option.closest('.theme-card');
    const grid = option.closest('[data-theme-catalog]');
    if (!(card instanceof HTMLElement) || !(grid instanceof HTMLElement)) {
      throw new Error('主题卡片或主题网格不存在');
    }
    const frame = card.getBoundingClientRect();
    const optionStyle = getComputedStyle(option);
    const cardStyle = getComputedStyle(card);
    return {
      card: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      grid: { scrollWidth: grid.scrollWidth, scrollHeight: grid.scrollHeight },
      overflowEffect: [
        cardStyle.boxShadow,
        cardStyle.transform,
        optionStyle.boxShadow,
        optionStyle.transform,
      ].join('|'),
    };
  });
}

async function expectStableHover(page: Page, id: string): Promise<void> {
  const option = page.locator(`[data-theme-option="${id}"]`);
  await option.scrollIntoViewIfNeeded();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  const before = await hoverFrameOf(page, id);
  await option.hover();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  expect(await hoverFrameOf(page, id)).toEqual(before);
  await page.mouse.move(0, 0);
}

it('主题列表按需加载预览且悬停不改变卡片几何与滚动范围', async () => {
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/theme-preview-visibility.html`);
    const last = page.locator('[data-theme-preview="user-79"]');
    await last.waitFor();
    await page.waitForFunction(() => {
      const first = document.querySelector<HTMLElement>('[data-theme-preview="user-0"]');
      return first?.style.backgroundImage !== '';
    });
    const initial = await page
      .locator('[data-theme-preview]')
      .evaluateAll(
        (nodes) =>
          nodes.filter((node) => (node as HTMLElement).style.backgroundImage !== '').length,
      );
    expect(initial).toBeGreaterThan(0);
    expect(initial).toBeLessThan(80);
    await expectStableHover(page, 'user-0');

    await last.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const first = document.querySelector<HTMLElement>('[data-theme-preview="user-0"]');
      const final = document.querySelector<HTMLElement>('[data-theme-preview="user-79"]');
      return first?.style.backgroundImage === '' && final?.style.backgroundImage !== '';
    });
    await expectStableHover(page, 'user-79');
    expect(await page.getByText(`主题 ${'很长的名称'.repeat(24)}`).isVisible()).toBe(true);
  } finally {
    await browser.close();
    await server.close();
  }
}, 60_000);
