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
    cacheDir: '/private/tmp/topos-r27i-vite-cache',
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

// 沙箱外：node --test tools/r27i-browser.test.mjs
// 变异：R27I_MUTATION=height / check；对应几何用例必须失败。
for (const scheme of ['light', 'dark']) {
  for (const width of [420, 1000]) {
    test(`模型条目、键盘与请求 ${scheme} ${width}`, async () => {
      const page = await browser.newPage({
        viewport: { width, height: 850 },
        reducedMotion: 'reduce',
      });
      const requests = [];
      await page.route('**/r27i-rpc', async (route) => {
        const request = route.request().postDataJSON();
        if (request.method === 'session.submit') {
          requests.push(request.params);
        }
        await route.fulfill({
          json:
            request.method === 'model.presentation.get'
              ? {
                  revision: 1,
                  grouping: 'provider',
                  sourceOrder: [],
                  hiddenProfileIds: [],
                  groups: [],
                }
              : {},
        });
      });
      page.on('pageerror', (error) => assert.fail(error.message));
      try {
        await page.goto(`${base}tools/r27i-surface.html?scheme=${scheme}`);
        await page.locator('[data-plus-toggle]').click();
        assert.equal(await page.getByRole('radiogroup', { name: '思考档位' }).count(), 0);
        await page.keyboard.press('Escape');
        const trigger = page.locator('[data-composer-model]');
        await trigger.click();
        const menu = page.locator('[data-model-menu]');
        const selected = menu.locator('[data-model-option="reason-34"]');
        await selected.waitFor();
        await page.waitForFunction(() => {
          const row = document.querySelector('[data-model-option="reason-34"]');
          const container = row?.parentElement?.parentElement;
          if (!row || !container) {
            return false;
          }
          const r = row.getBoundingClientRect(),
            c = container.getBoundingClientRect();
          return r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
        });
        if (process.env.R27I_MUTATION === 'height') {
          await page.addStyleTag({
            content: '[data-model-choice] { height:32px !important; min-height:32px !important; }',
          });
        }
        if (process.env.R27I_MUTATION === 'check') {
          await page.addStyleTag({
            content: '[data-model-choice] > svg { transform:translateY(-60px) !important; }',
          });
        }
        const geometry = async () =>
          menu.locator('[data-model-choice]').evaluateAll((nodes) =>
            nodes.map((node) => {
              const rect = (el) => {
                const r = el.getBoundingClientRect();
                return {
                  left: r.left,
                  right: r.right,
                  top: r.top,
                  bottom: r.bottom,
                  height: r.height,
                };
              };
              return {
                row: rect(node),
                content: Array.from(node.querySelectorAll('span, small, svg')).map(rect),
              };
            }),
          );
        const rows = await geometry();
        for (let i = 0; i < rows.length; i++) {
          const { row, content } = rows[i];
          if (i) {
            assert.ok(rows[i - 1].row.bottom <= row.top + 1, '条目不能相交');
          }
          for (const box of content) {
            assert.ok(
              box.top >= row.top - 1 && box.bottom <= row.bottom + 1,
              '内容与勾选必须归属于整条',
            );
          }
        }
        const before = await selected.boundingBox();
        await selected.hover();
        assert.deepEqual(await selected.boundingBox(), before, '悬停不能改变布局');
        const check = await selected.locator(':scope > svg').boundingBox();
        assert.ok(Math.abs(check.y + check.height / 2 - (before.y + before.height / 2)) < 2);
        const name = selected.locator('span').last();
        assert.ok(
          await name.evaluate((node) => node.scrollWidth > node.clientWidth),
          '长名称应省略',
        );
        await menu.getByRole('searchbox').click();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        assert.equal(
          await page.evaluate(() => document.activeElement?.getAttribute('data-model-option')),
          'reason-0',
        );
        await menu.getByRole('radio', { name: '高', exact: true }).locator('..').click();
        await page.keyboard.press('Escape');
        assert.equal(await trigger.evaluate((node) => node === document.activeElement), true);
        const send = async () => {
          await page.locator('[data-composer-input]').fill('验证模型参数');
          const response = page.waitForResponse(
            (response) =>
              response.url().endsWith('/r27i-rpc') &&
              response.request().postDataJSON()?.method === 'session.submit',
          );
          await page.locator('[data-composer-send="send"]').click();
          await response;
          await page.waitForFunction(
            () => document.querySelector('[data-composer-input]')?.textContent === '',
          );
        };
        await send();
        assert.equal(
          requests.at(-1).thinkingValue ?? requests.at(-1).modelSelection?.thinkingValue,
          'high',
        );
        await trigger.click();
        await menu.locator('[data-model-option="plain"]').click();
        await trigger.click();
        assert.equal(await menu.getByRole('radiogroup', { name: '思考档位' }).count(), 0);
        await page.keyboard.press('Escape');
        await send();
        const payload = requests.at(-1);
        assert.equal(Object.hasOwn(payload, 'thinkingValue'), false);
        assert.equal(Object.hasOwn(payload.modelSelection ?? {}, 'thinkingValue'), false);
        // 共用菜单：权限及工作区条目内容不能逃出所属按钮。
        for (const [selector, popup] of [
          ['[data-permission-pick]', '[data-permission-menu]'],
          ['[data-workspace-pick]', '[data-workspace-menu]'],
        ]) {
          await page.locator(selector).click();
          for (const button of await page.locator(`${popup} button`).all()) {
            assert.ok(
              await button.evaluate((node) =>
                Array.from(node.querySelectorAll('span,svg')).every((child) => {
                  const a = child.getBoundingClientRect(),
                    b = node.getBoundingClientRect();
                  return a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
                }),
              ),
            );
          }
          await page.keyboard.press('Escape');
        }
      } finally {
        await page.close();
      }
    });
  }
}
