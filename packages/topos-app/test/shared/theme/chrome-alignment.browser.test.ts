/**
 * **一件只有真引擎说得清的事**：层叠。
 *
 * 这几条全部由用户从截图上报，而这一轮已经有五次「描述对、根因错」——所以这份用例
 * 不读源码猜，它把整壳验收台（`app.html`，跑的是真的 `App`）拉起来，用
 * `getBoundingClientRect` 与 `getComputedStyle` 量。jsdom 给不出其中任何一个数：
 * 那里没有布局、没有层叠、没有 antd 运行时注入的样式表。
 *
 *  1. **图片灯箱工具条上的提示条被自己的浮层压住。** 用户说的是「被工具栏压住」，
 *     实测不是：`.ant-tooltip` 挂在 `document.body` 上、z-index 1070，而灯箱浮层
 *     也挂在 body 上、z-index 1200 且底色 0.94 不透明——提示条整条画在那层黑底
 *     **下面**。判据因此是"画在浮层之上"，不是"不被工具条盖住"。
 *
 * 跑法：`pnpm --filter @topos/app test:browser`。
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  /*
   * **不用包自己的 `vite.config.ts`**：那一份挂着把 sidecar 编出来的宿主插件，
   * 这一页一个宿主方法都不调。别名表则取用例那一张（`vitest.alias.ts`），
   * 工作区内的包因此从 `src` 读而不是从 `dist` 读——理由写在那份文件里。
   */
  server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

/** 整壳验收台。等到输入坞出现为止——那是"这一页真的装配完了"的第一个可见事实。 */
async function openShell(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20_000);
  await page.goto(`${baseUrl}app.html`);
  await page.locator('[data-composer-dock]').waitFor();
  return page;
}

describe('浮层与分栏的几何', () => {
  /*
   * ── 一、图片灯箱里的提示条画在浮层之上 ───────────────────────────────
   *
   * 「之上」有两种成立方式，两种都收：提示条挂进了浮层自己这棵树（那时它与浮层
   * 同一个层叠上下文，画在浮层的底色之后），或者它自己那一层的 z-index 高过浮层。
   * 只认其中一种会把另一种正确的实现判红。
   */
  it('图片灯箱工具条上的提示条画在浮层之上，不被浮层的底色压住', async () => {
    const page = await openShell();
    const tile = page.locator('[data-image-tile]').first();
    await tile.waitFor();
    await tile.scrollIntoViewIfNeeded();
    await page.locator('[data-image-tile-open]').first().click();
    await page.locator('[data-image-lightbox-toolbar]').waitFor();

    const zoom = page.locator('[data-image-lightbox-action="zoom-in"]');
    const rect = await zoom.boundingBox();
    expect(rect).not.toBeNull();
    /*
     * **用真鼠标驱动**：CDP 的 `CSS.forcePseudoState` 强制 hover 之后
     * `getComputedStyle` 读回来仍是旧值，而提示条本来就是靠真事件召出来的。
     */
    await page.mouse.move(
      (rect?.x ?? 0) + (rect?.width ?? 0) / 2,
      (rect?.y ?? 0) + (rect?.height ?? 0) / 2,
    );
    await page.locator('.ant-tooltip').waitFor();

    const order = await page.evaluate(() => {
      const tip = document.querySelector('.ant-tooltip');
      const overlay = document.querySelector('[data-image-lightbox]');
      if (tip === null || overlay === null) {
        return 'missing';
      }
      if (overlay.contains(tip)) {
        return 'above';
      }
      const layerOf = (node: Element): number => {
        const raw = getComputedStyle(node).zIndex;
        return raw === 'auto' ? 0 : Number(raw);
      };
      return layerOf(tip) > layerOf(overlay) ? 'above' : 'below';
    });
    expect(order).toBe('above');
    await page.close();
  }, 180_000);
});
