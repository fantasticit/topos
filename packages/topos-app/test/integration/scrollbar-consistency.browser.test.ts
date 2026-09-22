import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

it('应用自有滚动区只随平台和主题切换外观，两个方向仍可滚动', async () => {
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/scrollbar-consistency.html`);
    await page.locator('[data-scroll-probe="modal"]').waitFor();
    const read = async (mode: 'native' | 'styled', scheme: 'light' | 'dark') => {
      return page.evaluate(
        ([scrollbar, colorScheme]) => {
          document.documentElement.dataset['scrollbar'] = scrollbar;
          document.documentElement.dataset['scheme'] = colorScheme;
          return [...document.querySelectorAll<HTMLElement>('[data-scroll-probe]')].map((node) => {
            node.scrollTo({ top: 40, left: 40 });
            return {
              name: node.dataset['scrollProbe'],
              width: getComputedStyle(node, '::-webkit-scrollbar').width,
              height: getComputedStyle(node, '::-webkit-scrollbar').height,
              thumb: getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor,
              localWidth: getComputedStyle(node).scrollbarWidth,
              top: node.scrollTop,
              left: node.scrollLeft,
            };
          });
        },
        [mode, scheme] as const,
      );
    };
    const styledLight = await read('styled', 'light');
    const styledDark = await read('styled', 'dark');
    const native = await read('native', 'light');
    const nativeDark = await read('native', 'dark');
    await page.setViewportSize({ width: 500, height: 700 });
    const narrow = await read('styled', 'light');
    expect(styledLight.length).toBe(7);
    expect(new Set(styledLight.map((sample) => `${sample.width}/${sample.height}`)).size).toBe(1);
    expect(styledLight.every((sample) => sample.top === 40 && sample.left === 40)).toBe(true);
    expect(styledLight.map((sample) => sample.thumb)).toEqual(
      styledLight.map(() => styledLight[0]?.thumb),
    );
    expect(styledDark[0]?.thumb).not.toBe(styledLight[0]?.thumb);
    expect(native.every((sample) => sample.localWidth === 'auto')).toBe(true);
    expect(native.every((sample) => sample.width !== styledLight[0]?.width)).toBe(true);
    expect(nativeDark.every((sample) => sample.localWidth === 'auto')).toBe(true);
    expect(nativeDark.every((sample) => sample.width !== styledLight[0]?.width)).toBe(true);
    expect(narrow.every((sample) => sample.top === 40 && sample.left === 40)).toBe(true);
    expect(narrow.map((sample) => sample.width)).toEqual(styledLight.map((sample) => sample.width));
    const keyboardTarget = page.locator('[data-scroll-probe="queue"]');
    await keyboardTarget.evaluate((node) => node.scrollTo({ top: 0, left: 0 }));
    await keyboardTarget.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => keyboardTarget.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => keyboardTarget.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    await keyboardTarget.hover();
    const hoverThumb = await keyboardTarget.evaluate(
      (node) => getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor,
    );
    expect(hoverThumb).not.toBe(styledLight.find((sample) => sample.name === 'queue')?.thumb);
  } finally {
    await browser.close();
    await server.close();
  }
});
