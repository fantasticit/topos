/**
 * 技能详情弹窗在真浏览器里的几何验收（WebKit 与 Chromium 各一遍）。
 *
 * 弹窗经 portal 渲染在宿主 body 下、不在插件界面根之内，所以这里装的是**真的嵌入式产物**
 * （`vite build --mode embedded`），而不是 jsdom：样式作用域丢失、页脚按钮挤在一起这类缺陷，
 * 在 jsdom 里没有布局，量不出来。
 *
 * 只加载插件自己的产物与 antd（插件自己的依赖），不读取任何平台包的文件。弹窗高度、标题与
 * 关闭键位置属于平台对任意插件弹窗的保证，由 app 侧 `modal-titlebar.browser.test.ts` 覆盖。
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
const require = (id: string) => path.resolve(skillRoot, '..', '..', 'node_modules', id);

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>html[data-bg-image='on'] { --surface-content: transparent; }</style>
<link rel="stylesheet" href="/reset.css"></head>
<body><div id="host"></div><script type="module">
import * as surface from '/embedded.js';
if (location.search.includes('wallpaper')) document.documentElement.dataset.bgImage = 'on';
const host = document.getElementById('host');
const root = document.createElement('div');
root.dataset.pluginSurfaceRoot = 'skills';
const style = document.createElement('style');
style.textContent = surface.__toposSurfaceCss;
host.prepend(style);
host.append(root);
const items = [{ name: 'deck', description: 'd', origin: 'user', removable: true }];
const body = '# 标题\\n\\n见 [页面](svg/page.md) 与 [校验](validation.md)。\\n' + '\\n正文\\n'.repeat(80);
const selectedPath = '/home/user/skills/' + 'research-project-'.repeat(8);
const client = {
  call: async (m, params) => (m === 'conversation.create'
    ? (() => { root.hidden = true; window.__conversation = params.prompt; return {}; })()
    : m === 'workspace.list'
    ? { currentWorkspaceId: 'w', workspaces: [{ id: 'w', name: 'w' }] }
    : m === 'appearance.tokens' ? { appearance: { scheme: location.search.includes('dark') ? 'dark' : 'light' } }
    : m === 'folder.pick' ? { path: selectedPath } : {}),
  callControl: async (m) => (m === 'skill.list' ? items
    : m === 'skill.state' ? { disabled: [] }
    : m === 'skill.read' ? { body }
    : m === 'skill.install-dir' ? { installed: ['research'] } : {}),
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
    const url = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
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

  it('启动对话隐藏保留页面时，正文portal关闭且重新打开无残留', async () => {
    const page = await openDetail(1100, 800);
    try {
      await page.getByRole('button', { name: '使用此技能新建对话' }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      expect(
        await page.evaluate(() => (window as unknown as { __conversation: string }).__conversation),
      ).toBe('@skill{deck}');
      await page.locator('[data-plugin-surface-root]').evaluate((node) => {
        (node as HTMLElement).hidden = false;
      });
      await page.getByRole('button', { name: '查看deck' }).click();
      await page.getByRole('dialog').waitFor({ state: 'visible' });
    } finally {
      await page.close();
    }
  });

  it('图片主题下技能卡露出工作面，详情弹窗仍是不透明表面', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(`${baseUrl}?wallpaper`);
    await page.waitForFunction('window.__ready === true');
    const card = page.locator('.skill-card').first();
    expect(await card.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe(
      'rgba(0, 0, 0, 0)',
    );
    await page.getByRole('button', { name: '查看deck' }).click();
    const modal = page.locator('.skill-reader-modal .ant-modal-container');
    await modal.waitFor();
    expect(await modal.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(
      'rgba(0, 0, 0, 0)',
    );
    await page.close();
  });

  it.each(['light', 'dark'])('本地目录选择器在 560px %s 主题下可选路径且不溢出', async (scheme) => {
    const page = await browser.newPage({ viewport: { width: 560, height: 700 } });
    try {
      await page.goto(`${baseUrl}?${scheme}`);
      await page.waitForFunction('window.__ready === true');
      await page.getByRole('button', { name: '安装技能' }).click();
      await page.getByRole('radio', { name: '本地文件夹' }).click();
      const install = page.locator('.ant-modal-footer .ant-btn-primary');
      expect(await install.isDisabled()).toBe(true);
      await page.getByRole('button', { name: '选择文件夹' }).click();
      await page.waitForFunction(() =>
        document
          .querySelector('.skill-install-selection')
          ?.textContent?.includes('/home/user/skills/'),
      );
      const pathFits = await page
        .locator('.skill-install-selection')
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1);
      expect(pathFits).toBe(true);
      expect(await install.isDisabled()).toBe(false);
      expect(await page.getByRole('textbox', { name: '文件夹路径' }).count()).toBe(0);
      const box = await page.locator('.ant-modal-container').boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(560);
      if (_name === 'Chromium' && process.env['TOPOS_UI_IMPLEMENTATION_SHOTS'] !== undefined) {
        await page.screenshot({
          path: path.join(
            process.env['TOPOS_UI_IMPLEMENTATION_SHOTS']!,
            `implementation-picker-${scheme}.png`,
          ),
        });
      }
      await install.click();
      await page.locator('.ant-modal-container').waitFor({ state: 'hidden' });
    } finally {
      await page.close();
    }
  });

  for (const [width, height] of [
    [1100, 800],
    [900, 560],
    [560, 700],
  ] as const) {
    it(`${String(width)}x${String(height)}：页脚按钮有间距、右侧留白`, async () => {
      const page = await openDetail(width, height);
      try {
        const { panel, buttons } = (await boxes(page)) as {
          panel: Box;
          buttons: Box[];
        };
        expect(buttons.length).toBe(3);
        for (let index = 1; index < buttons.length; index += 1) {
          expect(buttons[index]!.left - buttons[index - 1]!.right).toBeGreaterThan(0);
        }
        expect(panel.right - buttons[2]!.right).toBeGreaterThan(0);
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

  it('正文起点与弹窗标题左对齐', async () => {
    const page = await openDetail(1100, 800);
    try {
      const shots = process.env['TOPOS_UI_IMPLEMENTATION_SHOTS'];
      if (shots !== undefined && _name === 'Chromium') {
        await page.locator('.skill-reader-modal').evaluate(async (modal) => {
          await Promise.all(
            modal.getAnimations({ subtree: true }).map((animation) => animation.finished),
          );
        });
        await page.screenshot({ path: path.join(shots, 'implementation-skill.png') });
      }
      const offset = await page.evaluate(() => {
        const title = document.querySelector('.skill-reader-modal .ant-modal-title');
        const body = document.querySelector('.skill-reader h1');
        if (title === null || body === null) {
          throw new Error('标题或正文缺失');
        }
        return Math.abs(title.getBoundingClientRect().left - body.getBoundingClientRect().left);
      });
      expect(offset).toBeLessThan(4);
    } finally {
      await page.close();
    }
  });
});
