/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';
import { settleR38Animations, readR38VisualState } from './r38-browser-support.mjs';

// 沙箱外：node --test tools/r38-browser.test.mjs
// WebKit：R38_BROWSER=webkit node --test tools/r38-browser.test.mjs
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.R38_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const reverseFocusTraversalKey = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const root = fileURLToPath(new URL('..', import.meta.url));
const artifacts =
  process.env.R38_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-r38-${browserName}`);
const results = [];
let server;
let browser;
let base;
before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-r38-vite-${browserName}`),
    resolve: {
      ...config.resolve,
      alias: {
        ...config.resolve.alias,
        '@': path.join(root, 'packages/topos-plugin-companions/src'),
      },
    },
    optimizeDeps: { entries: ['packages/topos-plugin-companions/test/r38.html'] },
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
const action = (page, name) => page.locator(`[data-memory-action="${name}"]`);
async function visualState(page, scheme, reducedMotion, dialog = false) {
  await settleR38Animations(page);
  const state = await page.locator('[data-r38-settings-surface]').evaluate(readR38VisualState);
  assert.equal(state.scheme, scheme);
  assert.ok(state.committed?.startsWith(`${scheme}:off:`));
  assert.ok(state.surfaceAlpha >= 0.99, '真实设置页表面必须提供背景');
  assert.equal(state.headings.length, 2);
  for (const heading of state.headings) {
    assert.ok(heading.contrast >= 4.5, `标题对比度 ${heading.contrast}`);
  }
  assert.ok(state.buttons.length > 0);
  for (const button of state.buttons) {
    assert.equal(button.insertedSpace, false, `按钮 ${button.action} 插入字间空格`);
  }
  if (dialog) {
    assert.ok(state.backdrop?.alpha > 0, '删除弹窗遮罩不得透明');
    assert.equal(state.backdrop.darkens, true, '删除弹窗遮罩必须压暗背景');
    if (reducedMotion === 'reduce') {
      assert.equal(state.backdrop.animationName, 'none');
      assert.ok(state.backdrop.transitionDurations.every((duration) => duration === 0));
    }
  }
  return state;
}
async function geometry(page) {
  return page.locator('[data-memory-list]').evaluate((list) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      list: box(list),
      rows: [...list.querySelectorAll('[data-memory-record]')].map((row) => ({
        row: box(row),
        text: row.querySelector('[data-memory-text]')
          ? box(row.querySelector('[data-memory-text]'))
          : null,
        actions: row.querySelector('[data-memory-actions]')
          ? box(row.querySelector('[data-memory-actions]'))
          : null,
      })),
      editor: document.querySelector('[data-memory-editor]')
        ? box(document.querySelector('[data-memory-editor]'))
        : null,
      input: document.querySelector('[data-memory-input]')
        ? box(document.querySelector('[data-memory-input]'))
        : null,
      editorOverflow: document.querySelector('[data-memory-editor]')
        ? document.querySelector('[data-memory-editor]').scrollWidth -
          document.querySelector('[data-memory-editor]').clientWidth
        : 0,
    };
  });
}
async function activeAction(page) {
  return page.evaluate(() => document.activeElement?.getAttribute('data-memory-action'));
}
async function traverseTo(page, expected, limit = 40) {
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    if ((await activeAction(page)) === expected) {
      return;
    }
  }
  assert.fail(`键盘无法到达 ${expected}`);
}
for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const reducedMotion of ['reduce', 'no-preference']) {
      test(`独立记忆真实组件 ${scheme}/${width}/${reducedMotion}`, async () => {
        const page = await browser.newPage({
          viewport: { width, height: 900 },
          colorScheme: scheme,
          reducedMotion,
        });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        const name = `${scheme}-${width}-${reducedMotion}`;
        try {
          await page.goto(`${base}packages/topos-plugin-companions/test/r38.html?scheme=${scheme}`);
          await page.locator('[data-memory-record]').first().waitFor();
          const readingVisual = await visualState(page, scheme, reducedMotion);
          const reading = await geometry(page);
          assert.equal(reading.rows.length, 15);
          assert.ok(reading.overflow <= 1);
          for (const item of reading.rows) {
            assert.ok(item.text.left >= item.row.left && item.actions.right <= item.row.right);
            if (width === 430) {
              assert.ok(item.actions.top >= item.text.bottom - 1);
            } else {
              assert.ok(item.actions.left >= item.text.right - 1);
            }
          }
          await page.screenshot({ path: path.join(artifacts, `${name}-list.png`), fullPage: true });
          // 从背景输入起，经真实键盘顺序遍历全部 15 条的两个操作。
          await page.getByRole('textbox').first().focus();
          for (let index = 0; index < 15; index += 1) {
            await page.keyboard.press(focusTraversalKey);
            assert.equal(await activeAction(page), 'edit');
            await page.keyboard.press(focusTraversalKey);
            assert.equal(await activeAction(page), 'delete');
          }
          await page.keyboard.press(focusTraversalKey);
          assert.equal(await activeAction(page), 'add');
          await action(page, 'edit').first().focus();
          await page.keyboard.press('Enter');
          await page.locator('[data-memory-input]').waitFor();
          await page.locator('[data-memory-input]').fill('长文本测试'.repeat(120));
          const editingVisual = await visualState(page, scheme, reducedMotion);
          const editing = await geometry(page);
          assert.equal(editing.rows.length, 15);
          assert.ok(editing.overflow <= 1 && editing.editorOverflow <= 1);
          assert.ok(Math.abs(editing.editor.left - reading.rows[0].text.left) <= 1);
          const inset = reading.rows[0].text.left - reading.rows[0].row.left;
          assert.ok(Math.abs(editing.editor.right - (editing.rows[0].row.right - inset)) <= 1);
          assert.ok(
            editing.input.left >= editing.editor.left &&
              editing.input.right <= editing.editor.right + 1,
          );
          assert.equal(
            await page
              .locator('[data-memory-record]')
              .first()
              .locator('[data-memory-text]')
              .count(),
            0,
          );
          if (reducedMotion === 'reduce') {
            assert.equal(
              await page
                .locator('[data-memory-editor]')
                .evaluate((node) => getComputedStyle(node).animationName),
              'none',
            );
          }
          await traverseTo(page, 'cancel', 2);
          await traverseTo(page, 'save', 2);
          await settleR38Animations(page);
          await page.screenshot({ path: path.join(artifacts, `${name}-edit.png`), fullPage: true });
          await page.keyboard.press('Escape');
          assert.equal(await activeAction(page), 'edit');
          await page.keyboard.press(focusTraversalKey);
          assert.equal(await activeAction(page), 'delete');
          const deleteOrigin = await page.evaluate(() =>
            document.activeElement?.getAttribute('data-memory-focus'),
          );
          await page.keyboard.press('Enter');
          await page.getByRole('dialog').waitFor();
          assert.equal(await activeAction(page), 'cancel-delete');
          const deleteVisual = await visualState(page, scheme, reducedMotion, true);
          for (let step = 0; step < 6; step += 1) {
            await page.keyboard.press(focusTraversalKey);
            assert.ok(
              await page.evaluate(() => Boolean(document.activeElement?.closest('dialog'))),
            );
            assert.equal(
              await activeAction(page),
              step % 2 === 0 ? 'confirm-delete' : 'cancel-delete',
            );
          }
          for (let step = 0; step < 6; step += 1) {
            await page.keyboard.press(reverseFocusTraversalKey);
            assert.ok(
              await page.evaluate(() => Boolean(document.activeElement?.closest('dialog'))),
            );
            assert.equal(
              await activeAction(page),
              step % 2 === 0 ? 'confirm-delete' : 'cancel-delete',
            );
          }
          await settleR38Animations(page);
          await page.screenshot({
            path: path.join(artifacts, `${name}-delete.png`),
            fullPage: true,
          });
          await page.keyboard.press('Escape');
          assert.equal(await activeAction(page), 'delete');
          assert.equal(
            await page.evaluate(() => document.activeElement?.getAttribute('data-memory-focus')),
            deleteOrigin,
          );
          assert.deepEqual(errors, []);
          results.push({
            name,
            reading,
            editing,
            readingVisual,
            editingVisual,
            deleteVisual,
            keyboard: true,
          });
        } finally {
          await page.close();
        }
      });
    }
  }
}
