/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 复用应用包已安装的 Vite/Playwright，不新增依赖；只在沙箱外启动。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const require = createRequire(path.join(app, 'package.json'));
const { chromium } = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
let server;
let browser;
let base;
before(async () => {
  const alias = {
    '@fixture/terminal': path.join(root, 'packages/topos-plugin-terminal/src/surface'),
    '@topos/ui': path.join(root, 'packages/topos-ui/src'),
    '@topos/core/protocol': path.join(root, 'packages/topos-core/src/protocol/index.ts'),
    '@topos/core/thinking': path.join(root, 'packages/topos-core/src/model/thinking.ts'),
    '@topos/core/plugin-commands': path.join(root, 'packages/topos-core/src/plugin/commands.ts'),
    '@topos/core/observability': path.join(root, 'packages/topos-core/src/observability/index.ts'),
    '@topos/plugin-contract': path.join(root, 'packages/topos-plugin-contract/src/index.ts'),
    '@topos/plugin-ui-api': path.join(root, 'packages/topos-plugin-ui-api/src/index.ts'),
    '@topos/doctor': path.join(root, 'packages/topos-doctor/src/index.ts'),
    '@': path.join(app, 'src'),
  };
  for (const name of ['react', 'react-dom', 'antd', '@phosphor-icons/react']) {
    const dependencyRequire =
      name === '@phosphor-icons/react'
        ? createRequire(path.join(root, 'packages/topos-plugin-assistant-channels/package.json'))
        : require;
    alias[name] = path.dirname(dependencyRequire.resolve(`${name}/package.json`));
  }
  server = await createServer({
    root,
    configFile: false,
    cacheDir: '/private/tmp/topos-r28-vite-cache',
    plugins: [react()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// 沙箱外：node --test tools/r28-browser.test.mjs
// 几何变异：R28_MUTATION=workspace / audit / composer，分别必须使对应用例失败。
async function open(testCase, scheme, width, extra = '', reduce = false) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  page.on('pageerror', (error) => assert.fail(error.message));
  await page.goto(
    `${base}tools/r28-surface.html?case=${testCase}&scheme=${scheme}${extra}${reduce ? '&reduce=1' : ''}`,
  );
  await page.locator('[data-fixture-ready]').waitFor();
  return page;
}
async function contained(locator) {
  const result = await locator.evaluate((node) => {
    const outer = node.getBoundingClientRect();
    return [...node.children].every((child) => {
      const rect = child.getBoundingClientRect();
      return (
        rect.top >= outer.top - 1 &&
        rect.bottom <= outer.bottom + 1 &&
        rect.left >= outer.left - 1 &&
        rect.right <= outer.right + 1
      );
    });
  });
  assert.ok(result, '内容必须完整包含在可点击行内');
}
for (const scheme of ['light', 'dark']) {
  for (const reduce of [false, true]) {
    for (const width of [390, 1100]) {
      test(`目录选择自适应与键盘 ${scheme} ${width} reduce=${reduce}`, async () => {
        const page = await open('workspace', scheme, width, '&large=1', reduce);
        try {
          const row = page.locator('[data-workspace-pick-folder]');
          await row.waitFor();
          if (process.env.R28_MUTATION === 'workspace') {
            await row.evaluate((node) => {
              node.style.height = '32px';
              node.style.minHeight = '0';
            });
          }
          await contained(row);
          await row.focus();
          await page.keyboard.press('Enter');
          await page.waitForFunction(
            () => document.querySelector('output')?.textContent === '/workspace/project',
          );
        } finally {
          await page.close();
        }
      });
      test(`审计相邻行不重叠与正确目标 ${scheme} ${width} reduce=${reduce}`, async () => {
        const page = await open('audit', scheme, width, '&large=1', reduce);
        try {
          const rows = page.locator('[data-audit-event]');
          await rows.first().waitFor();
          if (process.env.R28_MUTATION === 'audit') {
            await rows.evaluateAll((nodes) =>
              nodes.forEach((node) => {
                node.style.height = '32px';
              }),
            );
          }
          for (const row of await rows.all()) {
            await contained(row);
          }
          const rectangles = await rows.evaluateAll((nodes) =>
            nodes.map((n) => {
              const r = n.getBoundingClientRect();
              return { top: r.top, bottom: r.bottom };
            }),
          );
          rectangles.slice(1).forEach((r, i) => assert.ok(r.top >= rectangles[i].bottom - 1));
          await rows.nth(2).focus();
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => document.querySelector('output')?.textContent === '2');
        } finally {
          await page.close();
        }
      });
      test(`终端视口铺满单层表面 ${scheme} ${width} reduce=${reduce}`, async () => {
        const page = await open('terminal', scheme, width, '', reduce);
        try {
          await page.locator('.xterm-screen').waitFor();
          const rects = await page.locator('[data-terminal-body]').evaluate((node) => {
            const outer = node.getBoundingClientRect();
            const inner = node.querySelector('[aria-label]')?.getBoundingClientRect();
            return {
              outer: { x: outer.x, y: outer.y, w: outer.width, h: outer.height },
              inner: inner && { x: inner.x, y: inner.y, w: inner.width, h: inner.height },
            };
          });
          assert.ok(rects.inner);
          for (const key of ['x', 'y', 'w', 'h']) {
            assert.ok(Math.abs(rects.outer[key] - rects.inner[key]) <= 1, key);
          }
        } finally {
          await page.close();
        }
      });
      test(`切换长短会话保持输入工具栏高度 ${scheme} ${width} reduce=${reduce}`, async () => {
        const page = await open('composer', scheme, width, '', reduce);
        try {
          const toolbar = page.locator('[data-toolbar-fit]');
          await toolbar.waitFor();
          const first = await toolbar.boundingBox();
          const fit = await toolbar.getAttribute('data-toolbar-fit');
          await page.locator('[data-switch]').click();
          await page.locator('[data-target="true"]').waitFor();
          if (process.env.R28_MUTATION === 'composer') {
            await toolbar.evaluate((node) => {
              node.style.paddingBottom = '70px';
            });
          }
          const second = await toolbar.boundingBox();
          assert.equal(await toolbar.getAttribute('data-toolbar-fit'), fit);
          assert.ok(Math.abs(first.height - second.height) <= 1);
          await contained(toolbar);
        } finally {
          await page.close();
        }
      });
      test(`产品头像共用应用图标且快捷键可操作 ${scheme} ${width} reduce=${reduce}`, async () => {
        const page = await open('settings', scheme, width, '', reduce);
        try {
          const sources = await page
            .locator('[data-brand-avatar]')
            .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('src')));
          const reference = await page.locator('[data-reference-icon]').getAttribute('src');
          assert.ok(sources.length > 0 && sources.every((s) => s === reference));
          const rows = page.locator('[data-shortcut-row]');
          await rows.first().waitFor();
          for (const row of await rows.all()) {
            await contained(row);
          }
          const groups = page.locator(
            '[data-settings-section="bindings"] [data-wallpaper-surface]',
          );
          assert.equal(await groups.count(), 1);
        } finally {
          await page.close();
        }
      });
    }
  }
}
