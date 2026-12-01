/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';
import { settleR38Animations } from './r38-browser-support.mjs';

// 沙箱外：node --test tools/p1fg-browser.test.mjs
// WebKit：P1FG_BROWSER=webkit node --test tools/p1fg-browser.test.mjs
// 覆盖（P1-f / P1-g）：模型优先持有的引擎会话里，四类恢复态（未安装、版本、程序更新、登录失效）
// 的恢复行在输入框卡内、不横向溢出、动作按钮不出行；恢复态下发送禁用且可识别（`disabled` 与
// `aria-disabled`、输入坞 `data-composer-lock="send"`，不只靠颜色），草稿保留、按回车不发送；
// 「选择其他模型」可经键盘（WebKit 为 Alt+Tab）到达并打开模型菜单；亮暗两档 × 430 / 1100 宽。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'packages/topos-app/package.json'));
const pluginRequire = createRequire(
  path.join(root, 'packages/topos-plugin-external-agent/package.json'),
);
const playwright = require('playwright');
const browserName = process.env.P1FG_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const artifacts =
  process.env.P1FG_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p1fg-${browserName}`);
const results = [];
let server;
let browser;
let base;

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p1fg-vite-${browserName}`),
    resolve: {
      ...config.resolve,
      alias: {
        ...config.resolve.alias,
        '@fixture/external': path.join(root, 'packages/topos-plugin-external-agent/src/surface'),
        '@phosphor-icons/react': path.dirname(
          pluginRequire.resolve('@phosphor-icons/react/package.json'),
        ),
      },
    },
    optimizeDeps: { entries: ['tools/p1fg-surface.html'] },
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
  return page.evaluate(() => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    const card = document.querySelector('[data-composer="true"]');
    const row = document.querySelector('[data-external-grant-recovery]');
    const send = document.querySelector('[data-composer-send]');
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      viewport: innerWidth,
      card: card ? box(card) : null,
      row: row ? box(row) : null,
      rowClipped: row ? row.scrollWidth > row.clientWidth + 1 : null,
      actions: [...document.querySelectorAll('[data-external-grant-action]')].map((node) => ({
        action: node.getAttribute('data-external-grant-action'),
        box: box(node),
      })),
      lock: document.querySelector('[data-composer-lock]')?.getAttribute('data-composer-lock'),
      send: send
        ? {
            disabled: send.disabled === true,
            ariaDisabled: send.getAttribute('aria-disabled'),
          }
        : null,
      draft: document.querySelector('input[name="text"]')?.value ?? null,
    };
  });
}

async function focusAction(page, action) {
  await page.evaluate(() => document.activeElement?.blur());
  for (let step = 0; step < 30; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    const at = await page.evaluate(
      (name) => document.activeElement?.getAttribute('data-external-grant-action') === name,
      action,
    );
    if (at) {
      return true;
    }
  }
  return false;
}

for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const kind of ['missing', 'version', 'program-changed', 'signed-out']) {
      const name = `${scheme}-${width}-${kind}`;
      test(`引擎会话恢复态 ${name}`, async () => {
        const page = await browser.newPage({
          viewport: { width, height: 760 },
          colorScheme: scheme,
        });
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await page.goto(`${base}tools/p1fg-surface.html?scheme=${scheme}&kind=${kind}`);
          await page.locator(`[data-external-grant-recovery="${kind}"]`).waitFor();
          await page.locator('[data-composer-lock="send"]').waitFor();
          // 草稿保留：输入一句，回车不发送，正文还在。
          await page.locator('[data-composer-input]').click();
          await page.keyboard.type('保留的草稿');
          await page.keyboard.press('Enter');
          await settleR38Animations(page);
          const shape = await geometry(page);
          await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
          assert.ok(shape.overflow <= 1, `页面横向溢出 ${shape.overflow}`);
          assert.ok(shape.card && shape.row, '输入框卡与恢复行都应在');
          assert.ok(
            shape.row.left >= shape.card.left - 1 && shape.row.right <= shape.card.right + 1,
            '恢复行超出输入框卡',
          );
          assert.equal(shape.rowClipped, false, '恢复行内容溢出');
          for (const one of shape.actions) {
            assert.ok(
              one.box.left >= shape.row.left - 1 && one.box.right <= shape.row.right + 1,
              `动作 ${one.action} 超出恢复行`,
            );
          }
          assert.equal(shape.lock, 'send', '输入坞应标记为暂停发送');
          assert.equal(shape.send?.disabled, true, '发送按钮应禁用');
          assert.equal(shape.send?.ariaDisabled, 'true', '发送按钮应对读屏标记为不可用');
          assert.ok(shape.draft?.includes('保留的草稿'), '草稿应保留');
          assert.equal(
            await page.evaluate(() => document.documentElement.dataset.p1fgSent ?? null),
            null,
            '恢复态下不得发送',
          );
          // N16：键盘到达「选择其他模型」，回车打开模型菜单。
          assert.equal(
            await focusAction(page, 'choose-model'),
            true,
            '「选择其他模型」须能经键盘到达',
          );
          await page.keyboard.press('Enter');
          await page.locator('[data-model-menu]').waitFor();
          const expanded = await page
            .locator('[data-composer-model]')
            .getAttribute('aria-expanded');
          assert.equal(expanded, 'true', '模型菜单应打开');
          const opened = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          assert.ok(opened <= 1, `菜单打开后页面横向溢出 ${opened}`);
          await page.screenshot({ path: path.join(artifacts, `${name}-menu.png`) });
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
