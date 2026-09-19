/**
 * **「工作区 · 任务」那一行：离上面多远，以及滚起来之后还在不在。**
 *
 * 两条都只有真引擎答得出——`position: sticky` 会被祖先链上任意一个 `transform` /
 * `filter` / `contain` 悄悄废掉，而留白是两笔外边距叠出来的，jsdom 两样都不算。
 *
 * **不写死像素**：留白那条拿它与侧栏自己的列间距对比（同一档才算收拢），吸顶那条
 * 拿节头与滚动区顶沿对比。数会变，这两条关系不变。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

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

/** 开一页并等到任务列表真的长出来（用例要滚动，列表不够长就没得滚）。 */
async function openSidebar(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 620 } });
  await page.goto(`${baseUrl}test/first-paint-preview.html?delay=0&sessions=24`);
  await page.waitForSelector('[data-task-section-toggle]');
  await page.waitForFunction(
    () => {
      const scroll = document.querySelector('[data-sidebar-scroll]');
      return scroll !== null && scroll.scrollHeight - scroll.clientHeight > 40;
    },
    undefined,
    { timeout: 20_000, polling: 'raf' },
  );
  return page;
}

it('节头与上方导航之间只剩一笔间距，和侧栏自己那一档一样宽', async () => {
  const page = await openSidebar();
  try {
    const measured = await page.evaluate(() => {
      const sider = document.querySelector('[data-sidebar]') as HTMLElement;
      const navs = [...document.querySelectorAll('[data-sidebar] [data-nav-route]')];
      const last = navs[navs.length - 1] as HTMLElement;
      const head = document
        .querySelector('[data-task-section-toggle]')
        ?.closest('[data-task-section-head]') as HTMLElement;
      const headStyle = getComputedStyle(head);
      const textTop = head.getBoundingClientRect().top + Number.parseFloat(headStyle.paddingTop);
      return {
        whitespace: textTop - last.getBoundingClientRect().bottom,
        siderGap: Number.parseFloat(getComputedStyle(sider).rowGap),
      };
    });
    expect(measured.whitespace).toBeCloseTo(measured.siderGap, 0);
  } finally {
    await page.close();
  }
}, 60_000);

it('任务列表滚下去之后，节头仍然贴在滚动区顶上', async () => {
  const page = await openSidebar();
  try {
    const before = await page.evaluate(() => {
      const scroll = document.querySelector('[data-sidebar-scroll]') as HTMLElement;
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      return head.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    });
    expect(before).toBeCloseTo(0, 0);
    const after = await page.evaluate(() => {
      const scroll = document.querySelector('[data-sidebar-scroll]') as HTMLElement;
      scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight;
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      return {
        offset: head.getBoundingClientRect().top - scroll.getBoundingClientRect().top,
        scrolled: scroll.scrollTop,
      };
    });
    expect(after.scrolled).toBeGreaterThan(0);
    expect(after.offset).toBeCloseTo(0, 0);
  } finally {
    await page.close();
  }
}, 60_000);

it('吸顶那一行的底是不透明的，下面的任务行透不出来', async () => {
  const page = await openSidebar();
  try {
    const alpha = await page.evaluate(() => {
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      const color = getComputedStyle(head).backgroundColor;
      const parts = /rgba?\(([^)]+)\)/.exec(color)?.[1]?.split(',') ?? [];
      return parts.length < 4 ? 1 : Number.parseFloat(parts[3] ?? '1');
    });
    expect(alpha).toBe(1);
  } finally {
    await page.close();
  }
}, 60_000);

it('壁纸档下那一行照样不透明——内容层让路的那条规则不该漏到它身上', async () => {
  const page = await openSidebar();
  try {
    const alpha = await page.evaluate(() => {
      document.documentElement.dataset.bgImage = 'on';
      const head = document.querySelector('[data-task-section-head]') as HTMLElement;
      const color = getComputedStyle(head).backgroundColor;
      const parts = /rgba?\(([^)]+)\)/.exec(color)?.[1]?.split(',') ?? [];
      return parts.length < 4 ? 1 : Number.parseFloat(parts[3] ?? '1');
    });
    expect(alpha).toBe(1);
  } finally {
    await page.close();
  }
}, 60_000);
