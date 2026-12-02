/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { r34ViteConfig, listenR34Server, readR34Geometry } from './r34-browser-support.mjs';
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
let server;
let browser;
let base;
before(async () => {
  server = await createServer(await r34ViteConfig());
  base = await listenR34Server(server);
  browser = await playwright[process.env.R34_BROWSER ?? 'chromium'].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// 沙箱外：node --test tools/r34-browser.test.mjs
// 变异：R34_MUTATION=css node --test tools/r34-browser.test.mjs（预期 6 红）。
// WebKit：R34_BROWSER=webkit node --test tools/r34-browser.test.mjs
// R34_DIAGNOSTIC=1 输出旧 CSS 的脱敏几何，但保留断言，不把诊断当通过。
async function geometry(page) {
  return page.locator('[data-plus-summon-panel]').evaluate(readR34Geometry);
}

function insideX(inner, outer) {
  assert.ok(
    inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5,
    `横向溢出 ${JSON.stringify({ inner, outer })}`,
  );
}
function insideY(inner, outer) {
  assert.ok(
    inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5,
    `纵向溢出 ${JSON.stringify({ inner, outer })}`,
  );
}
for (const scheme of ['light', 'dark']) {
  for (const width of [320, 620, 1100]) {
    test(`真实 ComposerPlus ${scheme} ${width}px：滚动边界与键盘选择`, async () => {
      const page = await browser.newPage({
        viewport: { width, height: 700 },
        reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await page.goto(`${base}tools/r34-surface.html?scheme=${scheme}`);
        await page.locator('[data-plus-toggle]').click();
        await page.locator('[data-plus-item="summon-expert"]').click();
        await page.locator('[data-plus-summon-panel] [data-summon-search]').waitFor();
        assert.equal(await page.locator('[data-plus-summon-panel]').count(), 1);
        for (const kind of ['expert', 'group']) {
          if (kind === 'group') {
            await page
              .locator('[data-plus-summon-groups]')
              .locator('[aria-pressed="false"]')
              .click();
          }
          const initial = await geometry(page);
          if (process.env.R34_DIAGNOSTIC) {
            console.log(JSON.stringify({ scheme, width, kind, ...initial }));
          }
          assert.equal(initial.rows.length, 12);
          insideX(initial.panel, { left: 0, right: width });
          insideY(initial.panel, { top: 0, bottom: 700 });
          insideX(initial.picker, initial.panel);
          insideY(initial.picker, initial.panel);
          insideX(initial.search, initial.panel);
          insideY(initial.search, initial.panel);
          initial.rows.forEach((row) => insideX(row, initial.panel));
          assert.ok(initial.scrollHeight > initial.clientHeight, '列表必须独立滚动');
          assert.ok(initial.clientHeight > 0, '列表可用高度');
          assert.ok(initial.scrollWidth <= initial.clientWidth + 0.5, '无横向滚动');
          // 滚动列表中不可见项的原始 DOMRect 会在裁剪区外；逐项滚入后核对完整盒子。
          for (let i = 0; i < 12; i++) {
            const row = page.locator(`[data-summon-id="${kind}-${i}"]`);
            await row.evaluate((node) =>
              node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }),
            );
            const current = await geometry(page);
            insideY(current.rows[i], current.list);
            insideY(current.rows[i], current.panel);
            assert.deepEqual(current.search, initial.search, '搜索固定');
            assert.deepEqual(current.groups, initial.groups, '分组固定');
          }
          const search = page.locator('[data-summon-search]');
          await search.fill('zzzz-r34');
          await page.locator('[data-summon-empty]').waitFor();
          await search.fill('');
          await search.focus();
          // 进入首行后走到底，再向上；浏览器焦点与滚动状态是判据。
          for (let i = 0; i < 12; i++) {
            await page.keyboard.press('ArrowDown');
            assert.equal(
              await page.locator(':focus').getAttribute('data-summon-id'),
              `${kind}-${i}`,
            );
            const current = await geometry(page);
            insideY(current.rows[i], current.list);
          }
          await page.keyboard.press('ArrowUp');
          assert.equal(await page.locator(':focus').getAttribute('data-summon-id'), `${kind}-10`);
          insideY((await geometry(page)).rows[10], (await geometry(page)).list);
        }
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.body.dataset.picked === 'r34:group-10');
        await page.locator('[data-summon-menu]').waitFor({ state: 'hidden' });
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
}
