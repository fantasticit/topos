import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

let server: ViteDevServer;
let browser: Browser;
let page: Page;
beforeAll(async () => {
  const externalBase = process.env.TOPOS_BROWSER_TEST_BASE_URL;
  if (externalBase === undefined) {
    server = await createServer({
      root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'),
      configFile: false,
      cacheDir: browserTestCacheDir(import.meta.url),
      plugins: [react()],
      resolve: { alias: { ...TEST_ALIAS } },
      server: { host: '127.0.0.1', port: 0 },
    });
    await server.listen();
  }
  browser = await chromium.launch();
  page = await browser.newPage();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function measure() {
  return page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-sidebar-scroll]')!;
    const card = document.querySelector<HTMLElement>('[data-sidebar-row]')!;
    const rect = card.getBoundingClientRect();
    const rows = [
      ...document.querySelectorAll<HTMLElement>('[data-session], [data-workspace-group]'),
    ];
    return {
      scrollWidth: scroll.scrollWidth,
      clientWidth: scroll.clientWidth,
      scrollLeft: scroll.scrollLeft,
      vertical: scroll.scrollHeight > scroll.clientHeight,
      card: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      rows: rows.map((row) => ({
        width: row.getBoundingClientRect().width,
        scrollWidth: row.scrollWidth,
        clientWidth: row.clientWidth,
      })),
    };
  });
}
it.each(['', '&many=1&short=1', '&loading=1'])(
  '侧栏切换与展开时容器不横向溢出：%s',
  async (query) => {
    await page.goto(
      `${process.env.TOPOS_BROWSER_TEST_BASE_URL ?? server.resolvedUrls!.local[0]}test/sidebar-containment.html?scheme=dark${query}`,
    );
    await page.waitForSelector('[data-sidebar-row]');
    const before = await measure();
    console.log('R26c-before', JSON.stringify(before));
    expect(before.scrollWidth).toBeLessThanOrEqual(before.clientWidth);
    if (await page.locator('[data-session]').count()) {
      await page.locator('[data-session]').last().click();
      const after = await measure();
      console.log('R26c-after', JSON.stringify(after));
      expect(after.scrollLeft).toBe(0);
      expect(after.scrollWidth).toBeLessThanOrEqual(after.clientWidth);
      expect(after.card).toEqual(before.card);
      await page.locator('[data-select-workspace]').click();
      expect((await measure()).card).toEqual(before.card);
    }
  },
);

it.each(['light', 'dark'])('切换任务时文字列逐帧恒定：%s', async (scheme) => {
  await page.goto(
    `${process.env.TOPOS_BROWSER_TEST_BASE_URL ?? server.resolvedUrls!.local[0]}test/sidebar-containment.html?scheme=${scheme}`,
  );
  await page.waitForSelector('[data-sidebar-item] strong');
  const mutation = process.env.TOPOS_CARD_GAP_MUTATION === '1';
  for (let index = 0; index < 4; index += 1) {
    const samples = await page.evaluate(
      async ({ index, mutation }) => {
        const title = document.querySelector<HTMLElement>('[data-sidebar-item] strong')!;
        const card = title.closest<HTMLElement>('button')!;
        const target = document.querySelectorAll<HTMLElement>('[data-session]')[index % 2]!;
        const xs = [title.getBoundingClientRect().x];
        // 在动作前安装采样器，覆盖首次提交与完整330ms回落，而非只测最终布局。
        const sampling = new Promise<number[]>((resolve) => {
          let start: number | undefined;
          const frame = (now: number) => {
            start ??= now;
            xs.push(title.getBoundingClientRect().x);
            if (now - start >= 500) {
              resolve(xs);
            } else {
              requestAnimationFrame(frame);
            }
          };
          requestAnimationFrame(frame);
        });
        target.click();
        if (mutation) {
          // 可重复变异：恢复4px跳变和全属性回落，原断言必须失败。
          card.style.setProperty('transition', 'all 330ms linear', 'important');
          card.style.setProperty('gap', '10px', 'important');
          void card.offsetWidth;
          requestAnimationFrame(() => {
            card.style.setProperty('gap', '6px', 'important');
          });
        }
        return sampling;
      },
      { index, mutation },
    );
    expect(samples.length).toBeGreaterThan(2);
    expect(Math.max(...samples) - Math.min(...samples)).toBeLessThanOrEqual(0.5);
  }
});
