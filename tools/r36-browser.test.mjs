/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';

// 沙箱外：node --test tools/r36-browser.test.mjs
// WebKit：R36_BROWSER=webkit node --test tools/r36-browser.test.mjs
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.R36_BROWSER ?? 'chromium';
// macOS 键盘导航关闭时，WebKit 用 Alt+Tab 遍历非文本控件。
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
let server;
let browser;
let base;
before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: '/private/tmp/topos-r36-vite-cache',
    optimizeDeps: { entries: ['packages/topos-app/test/r36.html'] },
  });
  base = await listenR34Server(server);
  browser = await playwright[browserName].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});
for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const reducedMotion of ['reduce', 'no-preference']) {
      test(`真实侧栏卡片 ${scheme}/${width}/${reducedMotion}`, async () => {
        const page = await browser.newPage({ viewport: { width, height: 740 }, reducedMotion });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await page.goto(
            `${base}packages/topos-app/test/r36.html?scheme=${scheme}${width === 430 ? '&narrow=1' : ''}`,
          );
          const card = page.locator('[data-update-notice][data-leaving="false"]');
          await card.waitFor();
          const geometry = await card.evaluate((node) => {
            const sidebar = node.closest('[data-sidebar]');
            const tasks = sidebar.querySelector('[data-sidebar-scroll]');
            const rect = (target) => {
              const r = target.getBoundingClientRect();
              return {
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
                height: r.height,
              };
            };
            return {
              card: rect(node),
              sidebar: rect(sidebar),
              tasks: rect(tasks),
              overflow: node.scrollWidth > node.clientWidth,
              scrollable: tasks.scrollHeight > tasks.clientHeight,
            };
          });
          assert.ok(geometry.card.left >= geometry.sidebar.left);
          assert.ok(geometry.card.right <= geometry.sidebar.right);
          assert.ok(geometry.card.bottom <= geometry.sidebar.bottom);
          assert.ok(geometry.tasks.bottom <= geometry.card.top);
          assert.ok(geometry.tasks.height > 80);
          assert.equal(geometry.overflow, false);
          assert.equal(geometry.scrollable, true);
          const unfocusedShadow = await page
            .locator('[data-update-install]')
            .evaluate((node) => getComputedStyle(node).boxShadow);
          await page.locator('[data-update-dismiss]').focus();
          await page.keyboard.press(focusTraversalKey);
          assert.ok(
            await page
              .locator('[data-update-notes]')
              .evaluate((node) => node === document.activeElement),
          );
          await page.keyboard.press(focusTraversalKey);
          // 共享设计用 !important 清除 outline；主按钮以主题化内描边表达键盘焦点。
          // 比较聚焦前后，避免把按钮常驻阴影误判为焦点反馈。
          const focus = await page.locator('[data-update-install]').evaluate((node) => ({
            active: node === document.activeElement,
            keyboard: node.matches(':focus-visible'),
            shadow: getComputedStyle(node).boxShadow,
            outline: getComputedStyle(node).outlineStyle,
          }));
          assert.ok(focus.active && focus.keyboard, JSON.stringify(focus));
          assert.notEqual(focus.shadow, 'none', JSON.stringify(focus));
          assert.notEqual(
            focus.shadow,
            unfocusedShadow,
            JSON.stringify({ ...focus, unfocusedShadow }),
          );
          assert.ok(focus.shadow.includes('inset'), JSON.stringify(focus));
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => document.body.dataset.install === 'requested');
          await page.locator('[data-update-notes]').click();
          await page.getByRole('dialog').waitFor();
          await page.keyboard.press('Escape');
          await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await page.locator('[data-update-dismiss]').click();
          await page.locator('[data-update-notice]').waitFor({ state: 'hidden' });
          assert.ok(
            await page
              .locator('[data-sidebar-settings]')
              .evaluate((node) => node === document.activeElement),
          );
          assert.deepEqual(errors, []);
        } finally {
          await page.close();
        }
      });
    }
  }
}
