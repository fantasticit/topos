/**
 * 技能详情弹窗在真浏览器里的几何验收（WebKit 与 Chromium 各一遍）。
 *
 * 弹窗经 portal 渲染在宿主 body 下、不在插件界面根之内，所以这里装的是**真的嵌入式产物**
 * （`vite build --mode embedded`）加上宿主的全局弹窗样式，而不是 jsdom：样式作用域丢失、
 * 页脚按钮挤在一起这类缺陷，在 jsdom 里没有布局，量不出来。
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(here, '../..');
// 宿主全局弹窗样式只按路径读文件（不 import app 的任何 TS 模块）：弹窗经 portal 落在宿主 body 下，
// 样式归宿主，本用例要复现的正是“宿主样式叠加插件产物”。
const appRoot = path.resolve(skillRoot, '../topos-app');
const require = (id: string) => path.resolve(skillRoot, '..', '..', 'node_modules', id);

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/reset.css"><link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/modal.css"><link rel="stylesheet" href="/material.css">
<link rel="stylesheet" href="/button.css"></head>
<body><div id="host"></div><script type="module">
import * as surface from '/embedded.js';
const host = document.getElementById('host');
const root = document.createElement('div');
root.dataset.pluginSurfaceRoot = 'skills';
const style = document.createElement('style');
style.textContent = surface.__toposSurfaceCss;
host.prepend(style);
host.append(root);
const items = [{ name: 'deck', description: 'd', origin: 'user', removable: true }];
const body = '# 标题\\n\\n见 [页面](svg/page.md) 与 [校验](validation.md)。\\n' + '\\n正文\\n'.repeat(80);
const client = {
  call: async (m) => (m === 'workspace.list'
    ? { currentWorkspaceId: 'w', workspaces: [{ id: 'w', name: 'w' }] } : {}),
  callControl: async (m) => (m === 'skill.list' ? items
    : m === 'skill.state' ? { disabled: [] }
    : m === 'skill.read' ? { body } : {}),
  subscribe: () => () => undefined,
  report: async () => undefined,
  onInstances: () => () => undefined,
  close() {},
};
await surface.mountPluginSurface(root, client);
window.__ready = true;
</script></body></html>`;

const STATIC: Record<string, string> = {
  '/reset.css': require('.pnpm/node_modules/antd/dist/reset.css'),
  '/tokens.css': path.join(appRoot, 'src/shared/theme/tokens.css'),
  '/modal.css': path.join(appRoot, 'src/shared/theme/antd-modal.css'),
  '/material.css': path.join(appRoot, 'src/shared/theme/ui-material.css'),
  '/overlay-motion.css': path.join(appRoot, 'src/shared/theme/overlay-motion.css'),
  '/button.css': path.join(appRoot, 'src/shared/theme/antd-button.css'),
};

let outDir = '';
let server: http.Server;
let baseUrl = '';

beforeAll(() => {
  outDir = mkdtempSync(path.join(tmpdir(), 'skill-surface-'));
  execFileSync(
    'pnpm',
    [
      'exec',
      'vite',
      'build',
      '--config',
      'vite.surface.config.ts',
      '--mode',
      'embedded',
      '--outDir',
      outDir,
    ],
    { cwd: skillRoot, stdio: 'ignore', env: { ...process.env, NODE_ENV: 'production' } },
  );
  server = http.createServer((request, response) => {
    const url = request.url ?? '/';
    const file = url === '/embedded.js' ? path.join(outDir, 'embedded.js') : STATIC[url];
    if (url === '/') {
      response.setHeader('content-type', 'text/html');
      response.end(PAGE);
    } else if (file === undefined) {
      response.statusCode = 404;
      response.end();
    } else {
      response.setHeader('content-type', url.endsWith('.css') ? 'text/css' : 'text/javascript');
      response.end(readFileSync(file));
    }
  });
  return new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
      resolve();
    });
  });
}, 300_000);

afterAll(() => {
  server?.close();
  rmSync(outDir, { recursive: true, force: true });
});

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

async function boxes(page: Page): Promise<Record<string, Box | Box[] | null>> {
  return page.evaluate(() => {
    const box = (element: Element | null) => {
      if (element === null) {
        return null;
      }
      const { left, top, right, bottom } = element.getBoundingClientRect();
      return { left, top, right, bottom };
    };
    const one = (selector: string) => box(document.querySelector(selector));
    return {
      panel: one('.skill-reader-modal .ant-modal-container'),
      title: one('.skill-reader-modal .ant-modal-title'),
      close: one('.skill-reader-modal .ant-modal-close'),
      buttons: [...document.querySelectorAll('.skill-detail-footer button')].map((node) =>
        box(node),
      ) as Box[],
    };
  });
}

const engines: readonly [string, BrowserType][] = [
  ['WebKit', webkit],
  ['Chromium', chromium],
];

describe.each(engines)('技能详情弹窗几何（%s）', (_name, type) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await type.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  async function openDetail(width: number, height: number): Promise<Page> {
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(15_000);
    await page.goto(baseUrl);
    await page.waitForFunction('window.__ready === true');
    await page.getByRole('button', { name: '查看deck' }).click();
    await page.locator('.skill-detail-footer').waitFor();
    await page.locator('.skill-reader h1').waitFor();
    return page;
  }

  for (const [width, height] of [
    [1100, 800],
    [900, 560],
    [560, 700],
  ] as const) {
    it(`${String(width)}x${String(height)}：页脚按钮有间距、右侧留白，标题与关闭键完整落在弹窗内`, async () => {
      const page = await openDetail(width, height);
      try {
        const { panel, title, close, buttons } = (await boxes(page)) as {
          panel: Box;
          title: Box;
          close: Box;
          buttons: Box[];
        };
        expect(buttons.length).toBe(3);
        for (let index = 1; index < buttons.length; index += 1) {
          expect(buttons[index]!.left - buttons[index - 1]!.right).toBeGreaterThan(0);
        }
        expect(panel.right - buttons[2]!.right).toBeGreaterThan(0);
        expect(title.top).toBeGreaterThan(panel.top);
        expect(title.left).toBeGreaterThan(panel.left);
        expect(close.top).toBeGreaterThanOrEqual(panel.top);
        expect(close.right).toBeLessThanOrEqual(panel.right);
        expect(close.bottom).toBeLessThanOrEqual(panel.bottom);
        expect(panel.top).toBeGreaterThanOrEqual(0);
        expect(panel.bottom).toBeLessThanOrEqual(height);
      } finally {
        await page.close();
      }
    });
  }

  it('被拦截的相对链接降级成纯文本：不露内部标记，也不是可点击的链接', async () => {
    const page = await openDetail(1100, 800);
    try {
      const text = await page.locator('.skill-reader').innerText();
      expect(text).not.toMatch(/blocked/iu);
      expect(await page.locator('.skill-reader a').count()).toBe(0);
    } finally {
      await page.close();
    }
  });
});
