import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

it('仅主对话显示滚动条，其他区域隐藏滑块但两个方向仍可滚动', async () => {
  const server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
    // 默认会扫描根下全部 html 入口。夹具自己只 import 样式，没有依赖要预构建；放任扫描，
    // 疑似（未证实）：其他页面的依赖在测试进行中触发「重新优化 → 整页重载」，焦点与滚动位置随之清零；
    // 冷启动时与失败同时出现过 Re-optimizing dependencies 日志，只扫本夹具以排除这一干扰。
    optimizeDeps: { entries: ['test/scrollbar-consistency.html'] },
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
              display: getComputedStyle(node, '::-webkit-scrollbar').display,
              thumb: getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor,
              localWidth: getComputedStyle(node).scrollbarWidth,
              gutter: getComputedStyle(node).scrollbarGutter,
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
    expect(styledLight.length).toBe(6);
    expect(styledLight.every((sample) => sample.top === 40 && sample.left === 40)).toBe(true);
    const transcript = (samples: typeof styledLight) =>
      samples.find((sample) => sample.name === 'transcript');
    const secondary = (samples: typeof styledLight) =>
      samples.filter((sample) => sample.name !== 'transcript');
    expect(transcript(styledLight)?.localWidth).toBe('auto');
    expect(transcript(styledLight)?.display).not.toBe('none');
    expect(transcript(styledDark)?.thumb).not.toBe(transcript(styledLight)?.thumb);
    expect(transcript(native)?.localWidth).toBe('auto');
    expect(transcript(nativeDark)?.localWidth).toBe('auto');
    for (const samples of [styledLight, styledDark, native, nativeDark, narrow]) {
      expect(secondary(samples).every((sample) => sample.localWidth === 'none')).toBe(true);
      expect(secondary(samples).every((sample) => sample.display === 'none')).toBe(true);
      expect(secondary(samples).every((sample) => sample.gutter === 'auto')).toBe(true);
    }
    expect(narrow.every((sample) => sample.top === 40 && sample.left === 40)).toBe(true);
    const keyboardTarget = page.locator('[data-scroll-probe="queue"]');
    await keyboardTarget.evaluate((node) => node.scrollTo({ top: 0, left: 0 }));
    await keyboardTarget.focus();
    // 前置状态：焦点确实落在目标上、目标两个方向都溢出，再发按键；页面若被重载，焦点会丢，这里会如实报出。
    await expect
      .poll(() => keyboardTarget.evaluate((node) => document.activeElement === node))
      .toBe(true);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => keyboardTarget.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => keyboardTarget.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    await keyboardTarget.evaluate((node) => node.scrollTo({ top: 0, left: 0 }));
    await keyboardTarget.hover();
    await page.mouse.wheel(0, 160);
    await expect.poll(() => keyboardTarget.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  } finally {
    await browser.close();
    await server.close();
  }
});
