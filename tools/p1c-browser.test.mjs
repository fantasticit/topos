/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';
import { settleR38Animations } from './r38-browser-support.mjs';

// 沙箱外：node --test tools/p1c-browser.test.mjs
// WebKit：P1C_BROWSER=webkit node --test tools/p1c-browser.test.mjs
// 覆盖（M01/M02）：模型菜单打开后，引擎行右侧的引擎标识（图标 + 引擎名）不溢出行、不压住模型名；
// 与同名连接组分组并存；亮暗两档每枚标识只显示一张图；430 / 1100 宽、超长名字下页面不横向溢出、
// 菜单不出视口；键盘从页首经 Tab（WebKit 为 Alt+Tab）到达触发器、回车打开、方向键到达引擎行、
// 回车选中后菜单关闭，触发器换成该引擎图标并带引擎名的可访问名称。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.P1C_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const artifacts =
  process.env.P1C_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p1c-${browserName}`);
const results = [];
let server;
let browser;
let base;

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p1c-vite-${browserName}`),
    optimizeDeps: { entries: ['packages/topos-app/test/p1c-engine-menu.html'] },
  });
  base = await listenR34Server(server);
  browser = await playwright[browserName].launch();
  await mkdir(artifacts, { recursive: true });
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (results.length) {
    await writeFile(path.join(artifacts, 'results.json'), JSON.stringify(results, null, 2));
  }
});

async function menuGeometry(page) {
  return page.evaluate(() => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    const visible = (node) => getComputedStyle(node).display !== 'none';
    const panel = document.querySelector('[data-model-menu]');
    const rows = [...document.querySelectorAll('[data-engine-option]')].map((row) => {
      const mark = row.querySelector('[data-engine-mark]');
      const name = row.querySelector('span > span');
      return {
        row: box(row),
        mark: box(mark),
        name: box(name),
        icons: [...mark.querySelectorAll('[data-brand-icon]')]
          .filter(visible)
          .map((node) => node.getAttribute('data-brand-icon')),
        // 引擎名过长时在标识内截断是预期；行本身不得被内容撑出。
        rowClipped: row.scrollWidth > row.clientWidth + 1,
      };
    });
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      viewport: { width: innerWidth, height: innerHeight },
      panel: panel ? box(panel) : null,
      rows,
      engineGroups: document.querySelectorAll('[data-engine-source-group]').length,
      channelGroups: document.querySelectorAll('[data-model-channel-group]').length,
    };
  });
}

async function focusTrigger(page) {
  await page.evaluate(() => document.activeElement?.blur());
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    const at = await page.evaluate(
      () => document.activeElement?.hasAttribute('data-composer-model') === true,
    );
    if (at) {
      return true;
    }
  }
  return false;
}

for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const long of [false, true]) {
      const name = `${scheme}-${width}${long ? '-long' : ''}`;
      test(`模型菜单引擎行 ${name}`, async () => {
        const page = await browser.newPage({
          viewport: { width, height: 720 },
          colorScheme: scheme,
        });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          const params = [`scheme=${scheme}`, long ? 'long' : ''].filter(Boolean).join('&');
          await page.goto(`${base}packages/topos-app/test/p1c-engine-menu.html?${params}`);
          await page.locator('[data-composer-model]').waitFor();
          // 键盘：到达触发器、回车打开、方向键到达引擎行。
          assert.equal(await focusTrigger(page), true, '触发器须能经键盘到达');
          await page.keyboard.press('Enter');
          await page.locator('[data-engine-option]').first().waitFor();
          await settleR38Animations(page);
          const shape = await menuGeometry(page);
          await page.screenshot({ path: path.join(artifacts, `${name}-open.png`) });
          assert.ok(shape.overflow <= 1, `页面横向溢出 ${shape.overflow}`);
          assert.ok(shape.panel, '菜单应打开');
          assert.ok(
            shape.panel.left >= -1 && shape.panel.right <= shape.viewport.width + 1,
            '菜单超出视口',
          );
          assert.equal(shape.engineGroups, 2, '引擎行按来源分两组');
          assert.equal(shape.channelGroups, 1, '同名连接组单独存在、不合并');
          for (const row of shape.rows) {
            assert.ok(row.mark.width > 0, '引擎标识应可见');
            assert.ok(
              row.mark.left >= row.row.left - 1 && row.mark.right <= row.row.right + 1,
              '引擎标识溢出行',
            );
            assert.ok(row.name.right <= row.mark.left + 1, '模型名压住引擎标识');
            assert.equal(row.rowClipped, false, '行内容溢出');
            assert.deepEqual(row.icons, [scheme === 'dark' ? 'dark' : 'light']);
          }
          let reached = false;
          for (let step = 0; step < 6 && !reached; step += 1) {
            await page.keyboard.press('ArrowDown');
            reached = await page.evaluate(
              () => document.activeElement?.hasAttribute('data-engine-option') === true,
            );
          }
          assert.equal(reached, true, '方向键须能到达引擎行');
          const picked = await page.evaluate(() =>
            document.activeElement?.getAttribute('data-engine-id'),
          );
          await page.keyboard.press('Enter');
          await page.locator('[data-model-menu]').waitFor({ state: 'hidden' });
          const trigger = await page.locator('[data-composer-model]').evaluate((node) => ({
            engine: node.getAttribute('data-engine-selected'),
            label: node.querySelector('[data-engine-trigger]')?.getAttribute('aria-label') ?? null,
            icons: [...node.querySelectorAll('[data-brand-icon]')]
              .filter((icon) => getComputedStyle(icon).display !== 'none')
              .map((icon) => icon.getAttribute('data-brand-icon')),
            overflow: document.documentElement.scrollWidth - innerWidth,
          }));
          assert.equal(trigger.engine, picked, '触发器应换成所选引擎');
          assert.ok(trigger.label, '触发器图标应有引擎名的可访问名称');
          assert.deepEqual(trigger.icons, [scheme === 'dark' ? 'dark' : 'light']);
          assert.ok(trigger.overflow <= 1, `选中后页面横向溢出 ${trigger.overflow}`);
          await page.screenshot({ path: path.join(artifacts, `${name}-picked.png`) });
          assert.deepEqual(errors, []);
          results.push({ name, ok: true, shape, trigger });
        } catch (error) {
          results.push({ name, ok: false, error: String(error) });
          await page
            .screenshot({ path: path.join(artifacts, `${name}-failed.png`) })
            .catch(() => undefined);
          throw error;
        } finally {
          await page.close();
        }
      });
    }
  }
}
