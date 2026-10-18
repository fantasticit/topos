/**
 * 插件页 A2 在真浏览器里的布局验收（design §23.6 验收映射：窄窗口、长命令名、长理由、
 * 键盘顺序）。jsdom 没有布局，这几条只能在这里断。
 *
 * 设了 `TOPOS_A2_SHOTS=<目录>` 时，顺带把亮/暗 × 宽/窄各帧截图写进那个目录，供与初稿
 * 逐帧对照（「实现验收」图）。不设时只跑断言。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.env['TOPOS_A2_SHOTS'];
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

async function openFrame(frame: string, width: number, scheme = 'light'): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: width === 390 ? 2400 : 1500 } });
  page.setDefaultTimeout(8_000);
  page.on('pageerror', (error) => console.error(error));
  await page.goto(`${baseUrl}test/plugin-page-a2.html?frame=${frame}&scheme=${scheme}`, {
    timeout: 20_000,
  });
  await page.locator('[data-capability-group]').waitFor();
  return page;
}

async function noHorizontalScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  );
}

describe('插件页 A2 布局', () => {
  it('390px 窄窗口：单列、无横向滚动，长命令名换行、理由全文不被裁切', async () => {
    const page = await openFrame('rejected', 390);
    try {
      expect(await noHorizontalScroll(page)).toBe(true);
      const columns = await page
        .locator('[data-plugin-catalog-group] [data-catalog-plugin]')
        .evaluateAll(
          (cards) => new Set(cards.map((card) => card.getBoundingClientRect().left)).size,
        );
      expect(columns).toBe(1);
      const clipped = await page
        .locator('[data-command-rejected] p, [data-command-rejected] code')
        .evaluateAll(
          (nodes) =>
            nodes.filter(
              (node) =>
                node.scrollWidth > node.clientWidth + 1 ||
                node.scrollHeight > node.clientHeight + 1,
            ).length,
        );
      expect(clipped).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('读取失败：窄窗口下「重试」换到正文下方；Tab 先到「重试」再到卡片按钮', async () => {
    const page = await openFrame('error', 390);
    try {
      const body = await page.locator('[role="alert"] p').boundingBox();
      const retry = await page.locator('[data-plugin-commands-retry]').boundingBox();
      expect(retry !== null && body !== null && retry.y >= body.y + body.height - 1).toBe(true);
      expect(await noHorizontalScroll(page)).toBe(true);

      // 插件页已无页签：从文档起点开始 Tab，遇到的第一个按钮必须是「重试」，其后才是卡片按钮。
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
      const buttons: string[] = [];
      for (let step = 0; step < 6 && buttons.length < 2; step += 1) {
        await page.keyboard.press('Tab');
        const marker = await page.evaluate(() => {
          const active = document.activeElement;
          if (active?.tagName !== 'BUTTON') {
            return null;
          }
          return active.hasAttribute('data-plugin-commands-retry') ? 'retry' : 'other';
        });
        if (marker !== null) {
          buttons.push(marker);
        }
      }
      expect(buttons).toEqual(['retry', 'other']);
      expect(
        await page.evaluate(() => document.activeElement?.hasAttribute('data-plugin-config-open')),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it.each([
    ['light', 390],
    ['dark', 390],
    ['light', 1440],
  ] as const)(
    '%s %ipx：长标题换行，每个「配置」按钮完整留在视口内，行不横向溢出',
    async (scheme, width) => {
      const page = await openFrame('empty', width, scheme);
      try {
        expect(await noHorizontalScroll(page)).toBe(true);
        const geometry = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('[data-plugin-config-open]')].map((button) => {
            const rect = button.getBoundingClientRect();
            const row = button.closest('[data-catalog-plugin], [data-capability]');
            const rowRect = row?.getBoundingClientRect();
            return {
              inViewport: rect.left >= 0 && rect.right <= document.documentElement.clientWidth,
              insideRow: rowRect !== undefined && rect.right <= rowRect.right + 1,
            };
          }),
        );
        expect(geometry.length).toBeGreaterThanOrEqual(4);
        expect(geometry.every((one) => one.inViewport && one.insideRow)).toBe(true);
        const longTitles = await page
          .locator('[data-catalog-plugin="@fixture/plugin-long-catalog"] strong')
          .evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
        expect(longTitles).toBe(true);
      } finally {
        await page.close();
      }
    },
  );

  it('同一插件只有一张卡、一个「配置」；点击把插件 id 交给宿主；未启用的禁用且带原因', async () => {
    const page = await openFrame('empty', 390);
    try {
      const perPlugin = await page.evaluate(() =>
        [...document.querySelectorAll('[data-plugin-config-open]')].map((one) =>
          one.getAttribute('data-plugin-config-open'),
        ),
      );
      expect(new Set(perPlugin).size).toBe(perPlugin.length);
      expect(await page.locator('[data-catalog-plugin="@fixture/plugin-notes"]').count()).toBe(0);
      const disabled = page.locator('[data-plugin-config-open="@fixture/plugin-channels"]');
      expect(await disabled.isDisabled()).toBe(true);
      const describedBy = await disabled.getAttribute('aria-describedby');
      expect(describedBy).not.toBeNull();
      expect(
        (await page.locator(`[id="${describedBy ?? ''}"]`).textContent())?.length ?? 0,
      ).toBeGreaterThan(0);

      await page.locator('[data-plugin-config-open="@fixture/plugin-notes"]').click();
      expect(await page.evaluate(() => document.body.dataset['configOpened'])).toBe(
        '@fixture/plugin-notes',
      );
    } finally {
      await page.close();
    }
  });

  it('未生效的段落不进入 Tab 顺序', async () => {
    const page = await openFrame('rejected', 1440);
    try {
      const focusable = await page
        .locator(
          '[data-command-rejections] a, [data-command-rejections] button, [data-command-rejections] [tabindex]',
        )
        .count();
      expect(focusable).toBe(0);
    } finally {
      await page.close();
    }
  });

  it.runIf(shots !== undefined)('实现验收截图', async () => {
    const frames: Array<[string, number, string]> = [
      ['empty', 1440, 'light'],
      ['empty', 1440, 'dark'],
      ['rejected', 1440, 'light'],
      ['rejected', 1440, 'dark'],
      ['rejected', 390, 'light'],
      ['builtin', 1440, 'light'],
      ['error', 1440, 'light'],
      ['error', 1440, 'dark'],
      ['error', 390, 'light'],
    ];
    for (const [frame, width, scheme] of frames) {
      const page = await openFrame(frame, width, scheme);
      try {
        await page.evaluate(async () => document.fonts.ready.then(() => undefined));
        const suffix = width === 390 ? 'narrow' : scheme;
        await page.screenshot({
          path: path.join(shots ?? '', `ux-plugin-page-a2-impl-${frame}-${suffix}.png`),
          fullPage: true,
        });
      } finally {
        await page.close();
      }
    }
  });
});
