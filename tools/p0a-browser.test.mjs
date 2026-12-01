/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';
import { settleR38Animations } from './r38-browser-support.mjs';

// 沙箱外：node --test tools/p0a-browser.test.mjs
// WebKit：P0A_BROWSER=webkit node --test tools/p0a-browser.test.mjs
// 覆盖：授权行四类恢复态（未安装 / 版本 / 程序授权 / 登录）在亮暗、宽窄、减少动态效果下
// 不溢出、动作不出卡，且每个动作都能从输入框经键盘顺序到达。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.P0A_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const root = fileURLToPath(new URL('..', import.meta.url));
const artifacts =
  process.env.P0A_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p0a-${browserName}`);
const results = [];
let server;
let browser;
let base;

const KINDS = {
  missing: ['recheck', 'choose-model'],
  version: ['recheck', 'choose-model'],
  'program-changed': ['reauthorize', 'choose-model'],
  'signed-out': ['recheck', 'choose-model'],
};

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p0a-vite-${browserName}`),
    resolve: {
      ...config.resolve,
      alias: {
        ...config.resolve.alias,
        '@': path.join(root, 'packages/topos-plugin-external-agent/src'),
      },
    },
    optimizeDeps: { entries: ['packages/topos-plugin-external-agent/test/p0a.html'] },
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
  return page.locator('[data-external-grant-recovery]').evaluate((row) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const card = row.closest('[data-p0a-card]');
    const summary = row.querySelector('[data-external-grant-summary]');
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      rowOverflow: row.scrollWidth - row.clientWidth,
      summaryOverflow: summary.scrollWidth - summary.clientWidth,
      card: box(card),
      row: box(row),
      summary: box(summary),
      actions: [...row.querySelectorAll('[data-external-grant-action]')].map((node) => ({
        action: node.getAttribute('data-external-grant-action'),
        box: box(node),
        overflow: node.scrollWidth - node.clientWidth,
      })),
      // 只看本行自己的容器（按钮的过渡由共享控件按全局设置处理）。
      transitions: [row, ...row.children].flatMap((node) =>
        getComputedStyle(node)
          .transitionDuration.split(',')
          .map((value) => Number.parseFloat(value) || 0),
      ),
    };
  });
}

async function activeAction(page) {
  return page.evaluate(() => document.activeElement?.getAttribute('data-external-grant-action'));
}

async function reachable(page, expected) {
  await page.getByRole('textbox').first().focus();
  const seen = [];
  for (let step = 0; step < 12 && seen.length < expected.length; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    const action = await activeAction(page);
    if (action) {
      seen.push(action);
    }
  }
  return seen;
}

for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const reducedMotion of ['reduce', 'no-preference']) {
      for (const [kind, actions] of Object.entries(KINDS)) {
        for (const long of [false, true]) {
          const name = `${kind}-${scheme}-${width}-${reducedMotion}${long ? '-long' : ''}`;
          test(`授权行恢复态 ${name}`, async () => {
            const page = await browser.newPage({
              viewport: { width, height: 700 },
              colorScheme: scheme,
              reducedMotion,
            });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            try {
              await page.goto(
                `${base}packages/topos-plugin-external-agent/test/p0a.html?scheme=${scheme}&kind=${kind}${long ? '&long' : ''}`,
              );
              await page.locator(`[data-external-grant-recovery="${kind}"]`).waitFor();
              await settleR38Animations(page);
              const shape = await geometry(page);
              assert.ok(shape.overflow <= 1, `页面横向溢出 ${shape.overflow}`);
              assert.ok(shape.rowOverflow <= 1, `授权行溢出 ${shape.rowOverflow}`);
              assert.ok(shape.summaryOverflow <= 1, `提示文字溢出 ${shape.summaryOverflow}`);
              assert.deepEqual(
                shape.actions.map((one) => one.action),
                actions,
              );
              for (const one of shape.actions) {
                assert.ok(
                  one.box.left >= shape.card.left - 1 && one.box.right <= shape.card.right + 1,
                  `${one.action} 超出输入框卡片`,
                );
                assert.ok(one.overflow <= 1, `${one.action} 文字溢出`);
                assert.ok(one.box.top >= shape.summary.bottom - 1, `${one.action} 压住提示`);
              }
              if (reducedMotion === 'reduce') {
                assert.ok(
                  shape.transitions.every((value) => value <= 0.01),
                  '减少动态效果时恢复态不应有过渡',
                );
              }
              assert.deepEqual(await reachable(page, actions), actions, '动作须能经键盘到达');
              await page.keyboard.press('Enter');
              const fired = await page.evaluate(() => document.documentElement.dataset.p0aAction);
              assert.equal(fired, actions.at(-1));
              await page.screenshot({ path: path.join(artifacts, `${name}.png`), fullPage: true });
              assert.deepEqual(errors, []);
              results.push({ name, ok: true, shape });
            } catch (error) {
              results.push({ name, ok: false, error: String(error) });
              await page
                .screenshot({ path: path.join(artifacts, `${name}-failed.png`), fullPage: true })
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
}
