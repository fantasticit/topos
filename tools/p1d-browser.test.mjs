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

// 沙箱外：node --test tools/p1d-browser.test.mjs
// WebKit：P1D_BROWSER=webkit node --test tools/p1d-browser.test.mjs
// 覆盖（P01/P02、S02/S10）：选中引擎时输入框底栏的四档权限菜单在亮暗、430 / 1100 宽、减少动态效果下
// 不越出视口、行内文字不溢出；未声明的档禁用（原生 disabled、不可用光标、退出键盘顺序、点了不换档，
// 不只靠颜色）；「自动」一行带说明；「完全放行」先举确认、确认后才换档；主模型那一路仍是三档。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.P1D_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const artifacts =
  process.env.P1D_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p1d-${browserName}`);
const FIXTURE = 'packages/topos-app/test/p1d-engine-permission.html';
const results = [];
let server;
let browser;
let base;

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p1d-vite-${browserName}`),
    optimizeDeps: { entries: [FIXTURE] },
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
  return page.locator('[data-engine-permission-menu]').evaluate((menu) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const rows = [...menu.querySelectorAll('[data-engine-permission-option]')];
    const timings = [menu, ...rows, menu.parentElement].flatMap((node) => {
      const style = getComputedStyle(node);
      return [style.transitionDuration, style.animationDuration].flatMap((value) =>
        value.split(',').map((one) => Number.parseFloat(one) || 0),
      );
    });
    return {
      pageOverflow: document.documentElement.scrollWidth - innerWidth,
      viewport: { width: innerWidth, height: innerHeight },
      menu: box(menu),
      rows: rows.map((row) => ({
        level: row.getAttribute('data-engine-permission-option'),
        disabled: row.disabled,
        ariaDisabled: row.getAttribute('aria-disabled'),
        cursor: getComputedStyle(row).cursor,
        box: box(row),
        overflow: row.scrollWidth - row.clientWidth,
        hint: row.querySelector('[data-engine-permission-hint]') !== null,
        children: [...row.querySelectorAll('span')].map(box),
      })),
      timings,
    };
  });
}

function assertInside(inner, outer, label) {
  assert.ok(
    inner.left >= outer.left - 1 &&
      inner.right <= outer.right + 1 &&
      inner.top >= outer.top - 1 &&
      inner.bottom <= outer.bottom + 1,
    `${label} 越出 ${JSON.stringify(inner)} / ${JSON.stringify(outer)}`,
  );
}

/** 从触发器出发经键盘遍历，记下获得焦点的档位行；禁用档不应出现。 */
async function focusedLevels(page) {
  await page.locator('[data-permission-pick]').focus();
  const seen = [];
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    const level = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-engine-permission-option'),
    );
    if (level && !seen.includes(level)) {
      seen.push(level);
    }
    if (level === 'full') {
      break;
    }
  }
  return seen;
}

async function openMenu(page) {
  await page.locator('[data-permission-pick]').click();
  await page.locator('[data-engine-permission-menu]').waitFor();
  await settleR38Animations(page);
}

for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const reducedMotion of ['reduce', 'no-preference']) {
      const name = `${scheme}-${width}-${reducedMotion}`;
      test(`引擎权限四档 ${name}`, async () => {
        const page = await browser.newPage({
          viewport: { width, height: 720 },
          colorScheme: scheme,
          reducedMotion,
        });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await page.goto(`${base}${FIXTURE}?scheme=${scheme}`);
          await page.locator('[data-permission-pick]').waitFor();
          await openMenu(page);
          const shape = await geometry(page);
          const viewport = { left: 0, top: 0, right: width, bottom: shape.viewport.height };
          assert.ok(shape.pageOverflow <= 1, `页面横向溢出 ${shape.pageOverflow}`);
          assertInside(shape.menu, viewport, '权限菜单');
          assert.deepEqual(
            shape.rows.map((row) => row.level),
            ['read-only', 'ask-outside', 'native-auto', 'full'],
          );
          for (const row of shape.rows) {
            assert.ok(row.overflow <= 1, `${row.level} 文字溢出`);
            assertInside(row.box, shape.menu, `${row.level} 行`);
            for (const child of row.children) {
              assertInside(child, row.box, `${row.level} 行内容`);
            }
          }
          // 禁用档：不只靠颜色——原生禁用、不可用光标、退出键盘顺序、点了不换档。
          const readOnly = shape.rows[0];
          assert.equal(readOnly.disabled, true);
          assert.equal(readOnly.cursor, 'not-allowed');
          assert.deepEqual(
            shape.rows.filter((row) => row.hint).map((row) => row.level),
            ['native-auto'],
          );
          await page
            .locator('[data-engine-permission-option="read-only"]')
            .click({ force: true })
            .catch(() => undefined);
          assert.equal(
            await page.evaluate(() => document.documentElement.dataset.p1dPermission),
            undefined,
            '禁用档被点中后不应换档',
          );
          if (reducedMotion === 'reduce') {
            assert.ok(
              shape.timings.every((value) => value <= 0.01),
              `减少动态效果时菜单不应有过渡 ${JSON.stringify(shape.timings)}`,
            );
          }
          const seen = await focusedLevels(page);
          assert.equal(seen.includes('read-only'), false, '禁用档不应获得焦点');
          assert.deepEqual(seen, ['ask-outside', 'native-auto', 'full']);
          await page.screenshot({ path: path.join(artifacts, `${name}-menu.png`) });
          // 「完全放行」：键盘回车只举起确认，确认后才换档。
          await page.keyboard.press('Enter');
          await page.locator('[data-engine-permission-confirm]').waitFor();
          await settleR38Animations(page);
          assert.equal(
            await page.evaluate(() => document.documentElement.dataset.p1dPermission),
            undefined,
          );
          const armed = await page.locator('[data-engine-permission-menu]').evaluate((menu) => {
            const box = (node) => {
              const r = node.getBoundingClientRect();
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            };
            const confirm = menu.querySelector('[data-engine-permission-confirm]');
            const note = menu.querySelector('[data-engine-permission-note]');
            const rows = menu.querySelectorAll('[data-engine-permission-option]');
            return {
              menu: box(menu),
              confirm: box(confirm),
              note: box(note),
              lastRow: box(rows[rows.length - 1]),
              scrollable: menu.scrollHeight > menu.clientHeight + 1,
              confirmOverflow: confirm.scrollWidth - confirm.clientWidth,
            };
          });
          assertInside(armed.menu, viewport, '举起确认后的菜单');
          assert.ok(armed.note.top >= armed.lastRow.bottom - 1, '说明应在选项组之后');
          assert.ok(armed.confirm.top >= armed.note.bottom - 1, '确认应在说明之后');
          assert.ok(armed.confirmOverflow <= 1, '确认按钮文字溢出');
          if (!armed.scrollable) {
            assertInside(armed.confirm, armed.menu, '确认按钮');
          }
          await page.screenshot({ path: path.join(artifacts, `${name}-armed.png`) });
          await page.locator('[data-engine-permission-confirm]').click();
          await page.waitForFunction(
            () => document.documentElement.dataset.p1dPermission === 'full',
          );
          assert.equal(
            await page.locator('[data-permission-pick]').getAttribute('data-permission-danger'),
            'true',
          );
          assert.deepEqual(errors, []);
          results.push({ name, ok: true, shape, armed });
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

test('没有引擎选择时主模型那一路仍是三档', async () => {
  const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
  try {
    await page.goto(`${base}${FIXTURE}?mode=sandbox`);
    await page.locator('[data-permission-pick]').click();
    await page.locator('[data-permission-menu]').waitFor();
    const options = await page
      .locator('[data-sandbox-option]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-sandbox-option')));
    assert.deepEqual(options, ['read-only', 'workspace-write', 'danger-full-access']);
    assert.equal(await page.locator('[data-engine-permission-option]').count(), 0);
    results.push({ name: 'sandbox-unchanged', ok: true });
  } finally {
    await page.close();
  }
});
