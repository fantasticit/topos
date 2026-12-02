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
const playwright = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
let server;
let browser;
let base;
before(async () => {
  const alias = {
    '@fixture/terminal': path.join(root, 'packages/topos-plugin-terminal/src/surface'),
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
    cacheDir: '/private/tmp/topos-r31-vite-cache',
    plugins: [
      react(),
      {
        name: 'r31-restore-view-mutation',
        enforce: 'pre',
        transform(source, id) {
          if (process.env.R31_MUTATION === 'view' && id.endsWith('/TaskSession.tsx')) {
            return source.replace('scopeKey={', 'key={');
          }
        },
      },
    ],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await playwright[process.env.R31_BROWSER ?? 'chromium'].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// 指挥沙箱外：node --test tools/r31-browser.test.mjs
// WebKit：R31_BROWSER=webkit node --test tools/r31-browser.test.mjs
// R31_DIAGNOSTIC=1：保留检查结果并打印脱敏几何，便于未修基线取证。
// R31_MUTATION=view 恢复查看即重挂载；overflow 是人工注入正控制，不冒充旧溢出复现。
async function geometry(page) {
  return page.locator('[data-session]').evaluateAll((rows) => {
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, right: r.right };
    };
    const ancestors = new Set();
    rows.forEach((row) => {
      for (let p = row; p; p = p.parentElement) {
        ancestors.add(p);
      }
    });
    return {
      rows: rows.map((row) => {
        const action = row.parentElement.querySelector('[data-archive-session]');
        return {
          id: row.dataset.session,
          row: box(row),
          label: box(row.querySelector('[data-session-label]')),
          time: box(row.querySelector('time')),
          action: box(action),
          wrapper: box(row.parentElement),
        };
      }),
      ancestors: [...ancestors].map((node) => ({
        tag: node.tagName,
        sidebar: node.hasAttribute('data-sidebar'),
        scrollRegion: node.hasAttribute('data-sidebar-scroll'),
        left: node.scrollLeft,
        client: node.clientWidth,
        scroll: node.scrollWidth,
        box: box(node),
        overflow: getComputedStyle(node).overflow,
        gutter: getComputedStyle(node).scrollbarGutter,
      })),
    };
  });
}
function check(before, after, phase) {
  if (process.env.R31_DIAGNOSTIC) {
    console.log(JSON.stringify({ phase, ...after }));
    return;
  }
  assert.deepEqual(
    after.rows.map((r) => r.id),
    before.rows.map((r) => r.id),
    `${phase} 顺序`,
  );
  for (const row of after.rows) {
    const previous = before.rows.find((r) => r.id === row.id);
    for (const column of ['row', 'label', 'time', 'wrapper']) {
      for (const metric of ['x', 'width']) {
        assert.ok(
          Math.abs(row[column][metric] - previous[column][metric]) <= 0.5,
          `${phase} ${row.id} ${column}.${metric}: ${JSON.stringify({ previous, row })}`,
        );
      }
    }
    assert.ok(
      row.action.x >= row.wrapper.x && row.action.right <= row.wrapper.right + 0.5,
      `${phase} 归档超出行 ${JSON.stringify(row)}`,
    );
    assert.ok(row.time.right <= row.action.x + 0.5, `${phase} 时间与归档重叠`);
    for (const parent of after.ancestors.filter((p) => p.scrollRegion || p.sidebar)) {
      assert.ok(
        row.action.x >= parent.box.x && row.action.right <= parent.box.right + 0.5,
        `${phase} 归档超出列表 ${JSON.stringify({ row, parent })}`,
      );
    }
  }
  after.ancestors.forEach((p) => {
    assert.equal(p.left, 0, `${phase} scrollLeft ${JSON.stringify(p)}`);
    assert.ok(p.scroll <= p.client, `${phase} 内容溢出 ${JSON.stringify(p)}`);
  });
}
for (const scheme of ['light', 'dark']) {
  for (const width of [260, 220]) {
    test(`真实侧栏切换、悬停、键盘 ${scheme} ${width}px`, async () => {
      const page = await browser.newPage({
        viewport: { width: 1100, height: 760 },
        reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await page.goto(`${base}tools/r31-surface.html?scheme=${scheme}&width=${width}`);
        await page.locator('[data-session="r31-02"]').waitFor();
        await page.waitForFunction(
          () => document.querySelector('[data-session]')?.dataset.session === 'r31-02',
        );
        await page.locator('[data-hold]').click();
        if (process.env.R31_MUTATION === 'overflow') {
          await page
            .locator('[data-session]')
            .first()
            .locator('..')
            .evaluate((row) => {
              row.style.width = 'calc(100% + 12px)';
            });
        }
        const initial = await geometry(page);
        check(initial, initial, '初始');
        // 每帧留样，捕获切换后再恢复的瞬态顺序，而非只看最终收敛态。
        await page.evaluate(() => {
          window.r31Orders = [];
          const record = () => {
            window.r31Orders.push(
              [...document.querySelectorAll('[data-session]')].map((r) => r.dataset.session),
            );
            window.r31Frame = requestAnimationFrame(record);
          };
          record();
        });
        for (const id of ['r31-01', 'r31-03', 'r31-00', 'r31-02', 'r31-01']) {
          const row = page.locator(`[data-session="${id}"]`);
          await row.hover();
          check(initial, await geometry(page), `${id} hover`);
          await row.click();
          await page.waitForFunction(
            (selected) =>
              document.querySelector('[data-fixture-ready]')?.dataset.currentSession === selected,
            id,
          );
          check(initial, await geometry(page), `${id} click`);
          await row.focus();
          await page.keyboard.press('Tab');
          check(initial, await geometry(page), `${id} Tab`);
          // 明确覆盖浏览器默认 inline:'start' 的祖先滚动，不只覆盖 preventScroll 的路径。
          await row.evaluate((node) => node.scrollIntoView({ block: 'nearest' }));
          check(initial, await geometry(page), `${id} scrollIntoView`);
        }
        const orders = await page.evaluate(() => {
          cancelAnimationFrame(window.r31Frame);
          return window.r31Orders;
        });
        if (!process.env.R31_DIAGNOSTIC) {
          orders.forEach((order) =>
            assert.deepEqual(
              order,
              initial.rows.map((r) => r.id),
              '查看期间每帧顺序不变',
            ),
          );
        }
        await page.locator('[data-release]').click();
        await page.locator('[data-activity]').click();
        await page.waitForFunction(
          () => document.querySelector('[data-session]')?.dataset.session === 'r31-04',
        );
        assert.deepEqual(errors, [], '页面运行错误');
      } finally {
        await page.close();
      }
    });
  }
}
