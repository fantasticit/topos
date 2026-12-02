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

// 沙箱外：node --test tools/p0c-browser.test.mjs
// WebKit：P0C_BROWSER=webkit node --test tools/p0c-browser.test.mjs
// 覆盖（H01，用户裁决 D1/D4）：会话带执行者身份时，会话头画执行者（品牌图标 + 名字），人设身份栏不出现；
// 品牌图标查不到时只显示名字、不放占位图标；亮暗两档各只显示一张图；430 / 1100 宽、超长名字下不溢出、
// 不压住右侧操作；执行者身份栏不可聚焦，键盘仍能从页首到达检查器开关并触发。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.P0C_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const artifacts =
  process.env.P0C_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p0c-${browserName}`);
const results = [];
let server;
let browser;
let base;

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p0c-vite-${browserName}`),
    optimizeDeps: { entries: ['packages/topos-app/test/p0c-executor-header.html'] },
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

async function geometry(page) {
  return page.locator('[data-session-executor]').evaluate((bar) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    const workbar = document.querySelector('[data-testid="workbar"]');
    const toggle = document.querySelector('[data-inspector-toggle]');
    const visibleIcons = [...bar.querySelectorAll('[data-brand-icon]')].filter(
      (node) => getComputedStyle(node).display !== 'none',
    );
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      bar: box(bar),
      workbar: box(workbar),
      toggle: toggle ? box(toggle) : null,
      icons: visibleIcons.map((node) => node.getAttribute('data-brand-icon')),
      anyGraphic: bar.querySelectorAll('img, svg').length,
      identity: document.querySelectorAll('[data-session-identity]').length,
      focusable: bar.tabIndex >= 0 || bar.querySelector('button, a, [tabindex]') !== null,
    };
  });
}

async function reachesInspector(page) {
  await page.evaluate(() => document.activeElement?.blur());
  for (let step = 0; step < 12; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    const at = await page.evaluate(() => ({
      inspector: document.activeElement?.hasAttribute('data-inspector-toggle') === true,
      executor: document.activeElement?.closest('[data-session-executor]') !== null,
    }));
    assert.equal(at.executor, false, '执行者身份栏不应获得焦点');
    if (at.inspector) {
      return true;
    }
  }
  return false;
}

for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const icon of [true, false]) {
      for (const long of [false, true]) {
        const name = `${icon ? 'icon' : 'no-icon'}-${scheme}-${width}${long ? '-long' : ''}`;
        test(`会话头执行者身份 ${name}`, async () => {
          const page = await browser.newPage({
            viewport: { width, height: 480 },
            colorScheme: scheme,
          });
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          try {
            const params = [`scheme=${scheme}`, 'persona', icon ? 'icon' : '', long ? 'long' : '']
              .filter(Boolean)
              .join('&');
            await page.goto(`${base}packages/topos-app/test/p0c-executor-header.html?${params}`);
            await page.locator('[data-session-executor]').waitFor();
            await settleR38Animations(page);
            const shape = await geometry(page);
            assert.ok(shape.overflow <= 1, `页面横向溢出 ${shape.overflow}`);
            assert.equal(shape.identity, 0, '执行者在场时人设身份栏不应出现');
            assert.equal(shape.focusable, false, '执行者身份栏不应可聚焦');
            if (icon) {
              assert.deepEqual(shape.icons, [scheme === 'dark' ? 'dark' : 'light']);
            } else {
              assert.equal(shape.anyGraphic, 0, '查不到品牌图标时不应放占位图标');
            }
            assert.ok(shape.bar.width > 0, '执行者身份栏应可见');
            assert.ok(
              shape.bar.left >= shape.workbar.left - 1 &&
                shape.bar.right <= shape.workbar.right + 1,
              '执行者身份栏超出工作栏',
            );
            if (shape.toggle) {
              assert.ok(shape.bar.right <= shape.toggle.left + 1, '执行者身份栏压住检查器开关');
            }
            assert.equal(await reachesInspector(page), true, '检查器开关须能经键盘到达');
            await page.keyboard.press('Enter');
            const fired = await page.evaluate(() => document.documentElement.dataset.p0cInspector);
            assert.equal(fired, 'toggled');
            await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
            assert.deepEqual(errors, []);
            results.push({ name, ok: true, shape });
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
}
