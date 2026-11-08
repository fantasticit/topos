/**
 * **命令式弹出的浮层必须和上下文里弹出的长成同一个样。**
 *
 * antd 的静态方法（`message.open` / `Modal.confirm`）自己起一棵 React 树，不在
 * `ConfigProvider` 之下，主题算法因此不作用在它们身上——暗色档下弹出来的是一份浅色
 * 默认值。CSS 能把底、边、影补回来，补不到 antd 按 token 现算的那些色（`colorLink`、
 * `colorPrimary`、各级文本色），所以这件事只有在真引擎里量才看得见：jsdom 没有 cssinjs
 * 注入的那些规则，也没有 `getComputedStyle` 的层叠结果。
 *
 * ## 判据
 *
 * 同一份内容走两条路弹出来，逐格比较计算值：`hook` 那一路按定义吃得到当前主题，
 * 它就是参照。**不比对具体颜色**——颜色随主题与用户配色走，而「两条路不一样」在任何
 * 配色下都是错的。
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
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

type Cells = Record<string, string>;

let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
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

async function openPage(): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  page.setDefaultTimeout(8_000);
  await page.goto(`${baseUrl}test/antd-static-theme.html?scheme=dark`);
  await page.locator('[data-probe="imperative-message"]').waitFor();
  return page;
}

/** 每一格是「选择器 + 属性名」；读不到元素就记成空串，好让缺件本身也能被判出来。 */
async function readCells(
  page: Page,
  spec: readonly (readonly [string, string, string])[],
): Promise<Cells> {
  return page.evaluate((entries: readonly (readonly [string, string, string])[]) => {
    const out: Record<string, string> = {};
    for (const [name, selector, property] of entries) {
      const node = document.querySelector(selector);
      out[name] =
        node === null
          ? '缺件'
          : (getComputedStyle(node).getPropertyValue(property) || '未设置').trim();
    }
    return out;
  }, spec);
}

const MESSAGE_CELLS = [
  ['提示条底色', '.ant-message-notice', 'background-color'],
  ['提示条边色', '.ant-message-notice', 'border-top-color'],
  ['提示条外层色', '.ant-message-notice', 'color'],
  /*
   * **正文要读里面那一层，不是外层。** 外层那格由本仓的 CSS 直接写着，读它等于读自己
   * 刚写下的值；真正上屏的文字挂在 `.ant-message-notice-title` 上，而 antd 给那一层
   * 显式设了 `color`——继承在它面前不作数。改前的实测形态就是外层白、里层黑。
   */
  ['提示条正文色', '.ant-message-notice .ant-message-notice-title', 'color'],
  ['撤销按钮字色', '.ant-message-notice [data-archived-toast] .ant-btn', 'color'],
  /*
   * **这一格才是有区分力的那一格。**
   *
   * 上面四格全被 `antd-message.css` 与 `.undo` 那两条静态规则压着，静态方法弹出来的
   * 提示条在这几格上碰巧也对——把 `notifyArchived` 改回 antd 的静态 `message`，上面
   * 四格一条都不红（变异检验实测）。真正随主题走、CSS 补不到的是 antd 自己那套 token
   * 变量：静态那棵树上 `--ant-color-link` 停在 antd 缺省的蓝，上下文那棵树上它是当前
   * 配色的主色。今天提示条里只有一枚按钮显式盖掉了它，明天多一个链接就现形。
   */
  ['提示条的链接色变量', '.ant-message-notice [data-archived-toast] .ant-btn', '--ant-color-link'],
] as const;

const NOTICE_CELLS = [
  ['报错条底色', '.ant-message-notice', 'background-color'],
  ['报错条正文色', '.ant-message-notice .ant-message-notice-title', 'color'],
  ['报错条图标色', '.ant-message-notice .anticon', 'color'],
] as const;

const CONFIRM_CELLS = [
  ['确认框底色', '.ant-modal-confirm .ant-modal-container', 'background-color'],
  ['确认框标题色', '.ant-modal-confirm-title', 'color'],
  ['确认框正文色', '.ant-modal-confirm-paragraph', 'color'],
  ['主按钮底色', '.ant-modal-confirm-btns .ant-btn-primary', 'background-color'],
  ['主按钮字色', '.ant-modal-confirm-btns .ant-btn-primary', 'color'],
  ['次按钮字色', '.ant-modal-confirm-btns .ant-btn-default', 'color'],
  ['次按钮边色', '.ant-modal-confirm-btns .ant-btn-default', 'border-top-color'],
] as const;

async function armCells(
  probe: string,
  ready: string,
  spec: readonly (readonly [string, string, string])[],
): Promise<Cells> {
  const page = await openPage();
  try {
    await page.locator(`[data-probe="${probe}"]`).click();
    await page.locator(ready).waitFor();
    // 进场动画期间 cssinjs 还在注入，等一帧稳定值再读。
    await page.locator(ready).evaluate(
      (node: Element) =>
        new Promise<void>((resolve) => {
          const settle = (): void => {
            if (!/-appear|-enter/.test(node.className)) {
              resolve();
              return;
            }
            requestAnimationFrame(settle);
          };
          requestAnimationFrame(settle);
        }),
    );
    return await readCells(page, spec);
  } finally {
    await page.close();
  }
}

describe('命令式浮层的主题', () => {
  it('归档提示条两条路取到同一份计算值', async () => {
    const imperative = await armCells('imperative-message', '.ant-message-notice', MESSAGE_CELLS);
    const context = await armCells('context-message', '.ant-message-notice', MESSAGE_CELLS);
    expect(Object.values(imperative)).not.toContain('缺件');
    expect(imperative).toStrictEqual(context);
  });

  it('带图标的报错提示两条路取到同一份计算值', async () => {
    const imperative = await armCells('imperative-error', '.ant-message-notice', NOTICE_CELLS);
    const context = await armCells('context-error', '.ant-message-notice', NOTICE_CELLS);
    expect(Object.values(imperative)).not.toContain('缺件');
    expect(imperative).toStrictEqual(context);
  });

  it('确认框两条路取到同一份计算值', async () => {
    const imperative = await armCells('imperative-confirm', '.ant-modal-confirm', CONFIRM_CELLS);
    const context = await armCells('context-confirm', '.ant-modal-confirm', CONFIRM_CELLS);
    expect(Object.values(imperative)).not.toContain('缺件');
    expect(imperative).toStrictEqual(context);
  });
});
