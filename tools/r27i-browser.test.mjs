/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 复用应用包已安装的 Vite/Playwright，不新增依赖；只在沙箱外启动。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const reducedMotion = process.env.R27I_MOTION ?? 'reduce';
assert.ok(['reduce', 'no-preference'].includes(reducedMotion));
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
    plugins: [
      react(),
      {
        name: 'r27i-position-mutation',
        enforce: 'pre',
        transform(source, id) {
          if (
            process.env.R27I_MUTATION !== 'position' ||
            !id.split('?')[0].endsWith('/topos-ui/src/features/models/ui/composer-model.module.css')
          ) {
            return;
          }
          // 恢复定位根的 transition:all；允许 rc-trigger 临时 inset 进入过渡。
          const mutated = source.replace('transition-property: none;', 'transition-property: all;');
          assert.notEqual(mutated, source, '定位变异必须实际恢复根因');
          console.log(JSON.stringify({ type: 'mutation-hit', file: id, variant: 'position' }));
          return mutated;
        },
      },
    ],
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
// 变异：R27I_MUTATION=height / check / position；对应几何用例必须失败。
for (const scheme of ['light', 'dark']) {
  for (const width of [420, 1000]) {
    test(`模型条目、键盘与请求 ${scheme} ${width}`, async () => {
      const page = await browser.newPage({
        viewport: { width, height: 850 },
        reducedMotion,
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
        await page.addInitScript(() => {
          window.r27iScrollCalls = [];
          const native = Element.prototype.scrollIntoView;
          Element.prototype.scrollIntoView = function (...args) {
            const snapshot = () => {
              const ancestors = [];
              for (let node = this.parentElement; node; node = node.parentElement) {
                ancestors.push({ tag: node.tagName, scroll: [node.scrollLeft, node.scrollTop] });
              }
              return { ancestors, documentScroll: [scrollX, scrollY] };
            };
            const before = snapshot();
            native.apply(this, args);
            window.r27iScrollCalls.push({
              model: this.getAttribute('data-model-option'),
              before,
              after: snapshot(),
              stack: new Error().stack,
            });
          };
        });
        await page.goto(`${base}tools/r27i-surface.html?scheme=${scheme}`);
        await page.locator('[data-plus-toggle]').click();
        assert.equal(await page.getByRole('radiogroup', { name: '思考档位' }).count(), 0);
        await page.keyboard.press('Escape');
        const trigger = page.locator('[data-composer-model]');
        // 点击前布置逐帧采样，不能等 selected 可见/滚入后才开始取首帧。
        await page.evaluate(() => {
          const probe = { frames: [], done: false, ticks: 0, same: 0 };
          window.r27iOpening = probe;
          const box = (node) => {
            const r = node.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          };
          const layoutBox = (node) => {
            let x = 0,
              y = 0;
            for (let current = node; current; current = current.offsetParent) {
              x += current.offsetLeft;
              y += current.offsetTop;
              if (current.offsetParent) {
                x += current.offsetParent.clientLeft;
                y += current.offsetParent.clientTop;
              }
            }
            for (let current = node.parentElement; current; current = current.parentElement) {
              x -= current.scrollLeft;
              y -= current.scrollTop;
            }
            return { x, y, width: node.offsetWidth, height: node.offsetHeight };
          };
          const sample = () => {
            const menu = document.querySelector('[data-model-menu]');
            if (menu?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
              const rect = box(menu);
              // rc-trigger 的离屏测量容器尚未成为可见帧；部分越界仍必须记录。
              if (
                rect.width &&
                rect.height &&
                rect.x < innerWidth &&
                rect.y < innerHeight &&
                rect.x + rect.width > 0 &&
                rect.y + rect.height > 0
              ) {
                const frame = {
                  menu: layoutBox(menu),
                  visual: rect,
                  popupStyle: menu.parentElement.style.cssText,
                  popupTransform: getComputedStyle(menu.parentElement).transform,
                  popupClass: menu.parentElement.className,
                  popupComputed: Object.fromEntries(
                    [
                      'position',
                      'left',
                      'top',
                      'right',
                      'bottom',
                      'transitionProperty',
                      'transitionDuration',
                    ].map((key) => [key, getComputedStyle(menu.parentElement)[key]]),
                  ),
                  containingBlock: menu.parentElement.offsetParent?.tagName,
                  trigger: box(document.querySelector('[data-composer-model]')),
                  documentScroll: [scrollX, scrollY],
                  ancestors: [],
                };
                for (let parent = menu.parentElement; parent; parent = parent.parentElement) {
                  frame.ancestors.push({
                    tag: parent.tagName,
                    className: parent.className,
                    scroll: [parent.scrollLeft, parent.scrollTop],
                  });
                }
                const last = probe.frames.at(-1);
                probe.same =
                  last && JSON.stringify(last.menu) === JSON.stringify(frame.menu)
                    ? probe.same + 1
                    : 0;
                probe.frames.push(frame);
              }
            }
            const animating = document.getAnimations().some((one) => one.playState === 'running');
            if ((probe.same >= 12 && !animating) || ++probe.ticks >= 240) {
              probe.done = true;
            } else {
              requestAnimationFrame(sample);
            }
          };
          requestAnimationFrame(sample);
        });
        const anchorBefore = await trigger.boundingBox();
        const scrollBefore = await page.evaluate(() => [scrollX, scrollY]);
        await trigger.click();
        const menu = page.locator('[data-model-menu]');
        const selected = menu.locator('[data-model-option="reason-34"]');
        await page.waitForFunction(() => window.r27iOpening.done);
        const frames = await page.evaluate(() => window.r27iOpening.frames);
        assert.ok(frames.length >= 13, '必须取得首个可见帧和连续稳定帧');
        assert.equal(
          await page.evaluate(() => window.r27iOpening.same >= 12),
          true,
          '必须在采样上限内达到连续稳定状态',
        );
        const first = frames[0].menu;
        const stable = frames.at(-1).menu;
        const scrollCalls = await page.evaluate(() => window.r27iScrollCalls);
        const evidence = JSON.stringify({ frames, scrollCalls });
        console.log(
          JSON.stringify({
            scheme,
            width,
            mutation: process.env.R27I_MUTATION ?? 'none',
            reducedMotion,
            first,
            stable,
            frameCount: frames.length,
            scrollCalls,
          }),
        );
        assert.deepEqual(first, stable, `首帧必须就是最终位置：${evidence}`);
        for (const frame of frames) {
          assert.deepEqual(frame.menu, first, `可见后不得再次定位：${evidence}`);
          assert.deepEqual(frame.trigger, anchorBefore, `打开不得滚动锚点：${evidence}`);
          assert.deepEqual(frame.documentScroll, scrollBefore, `打开不得滚动文档：${evidence}`);
          assert.ok(
            frame.menu.x >= 8 &&
              frame.menu.y >= 8 &&
              frame.menu.x + frame.menu.width <= width - 8 &&
              frame.menu.y + frame.menu.height <= 850 - 8,
            `菜单四边必须保留 8px：${evidence}`,
          );
          assert.ok(
            frame.ancestors.every((one) => one.scroll.every((value) => value === 0)),
            `列表之外的祖先不得被滚动：${evidence}`,
          );
        }
        assert.equal(
          await selected.evaluate((row) => {
            const list = row.closest('[data-model-list]');
            const r = row.getBoundingClientRect(),
              c = list.getBoundingClientRect();
            return r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
          }),
          true,
          '打开应在列表内部滚到已选模型',
        );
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
        assert.deepEqual(await menu.boundingBox(), stable, '悬停不能移动浮层');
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
        // 再渲染两帧，捕获 focus/scroll 触发的异步对齐，不使用墙钟 sleep。
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        assert.deepEqual(await menu.boundingBox(), stable, '键盘移动不能移动浮层');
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
