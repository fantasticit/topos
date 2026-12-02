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
    const trace = await page.evaluate(
      async ({ index, mutation }) => {
        const root = document.getElementById('root')!;
        const selector = '[data-sidebar-item="identity"]';
        const target = document.querySelectorAll<HTMLElement>('[data-session]')[(index + 1) % 2]!;
        const beforeSession = root.dataset['currentSession'];
        const beforeCommits = Number(root.dataset['cardCommits']);
        const started = performance.now();
        const samples: { ms: number; x: number; gap: string }[] = [];
        // 每帧重新查询真实卡片，避免重挂载后读取已脱离文档的旧标题。
        const sample = () => {
          const card = document.querySelector<HTMLElement>(selector)!;
          const title = card.querySelector<HTMLElement>('strong')!;
          if (!card.isConnected || !title.isConnected || card.tagName !== 'BUTTON') {
            throw new Error('逐帧采样目标不是已连接的卡片按钮');
          }
          samples.push({
            ms: performance.now() - started,
            x: title.getBoundingClientRect().x,
            gap: getComputedStyle(card).columnGap,
          });
          return card;
        };
        sample();
        let frameCount = 0;
        const sampling = new Promise<void>((resolve) => {
          const frame = () => {
            frameCount += 1;
            const card = document.querySelector<HTMLElement>(selector)!;
            if (mutation && frameCount === 1) {
              // 先无过渡提交10px并保留一帧，确保实际产生4px位移。
              card.style.setProperty('transition', 'none', 'important');
              card.style.setProperty('gap', '10px', 'important');
            } else if (mutation && frameCount === 2) {
              card.style.setProperty('transition', 'all 330ms linear', 'important');
              card.style.setProperty('gap', '6px', 'important');
            }
            sample();
            if (performance.now() - started >= 500 && frameCount >= 3) {
              resolve();
            } else {
              requestAnimationFrame(frame);
            }
          };
          requestAnimationFrame(frame);
        });
        // 首次点击另一任务，后续交替；采样器在动作前注册。
        target.click();
        await sampling;
        const selected = document.querySelector<HTMLElement>('[data-session][data-current="true"]');
        return {
          mutation,
          target: target.dataset['session'],
          selected: selected?.dataset['session'],
          beforeSession,
          afterSession: root.dataset['currentSession'],
          beforeCommits,
          afterCommits: Number(root.dataset['cardCommits']),
          samples,
        };
      },
      { index, mutation },
    );
    const xs = trace.samples.map(({ x }) => x);
    const delta = Math.max(...xs) - Math.min(...xs);
    console.log('R26j-frames', JSON.stringify({ scheme, index, ...trace, delta }));
    expect(trace.beforeSession).not.toBe(trace.target);
    expect(trace.afterSession).toBe(trace.target);
    expect(trace.selected).toBe(trace.target);
    expect(trace.afterCommits).toBeGreaterThan(trace.beforeCommits);
    expect(trace.samples.length).toBeGreaterThan(3);
    expect(trace.samples.at(-1)!.ms).toBeGreaterThanOrEqual(500);
    expect(delta).toBeLessThanOrEqual(0.5);
  }
});
