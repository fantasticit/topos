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
    '@fixture/trajectory': path.join(root, 'packages/topos-plugin-trajectory/src/surface'),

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
    cacheDir: '/private/tmp/topos-r27h-vite-cache',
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

// R27H_MUTATION=privacy / detail / row：每次注入一种错误，正常验收必须失败。
async function openPage(query, width) {
  const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: 'reduce' });
  page.on('pageerror', (error) => assert.fail(error.message));
  await page.goto(`${base}tools/r27h-surface.html?${query}`);
  return page;
}
async function opaque(locator, minimum) {
  const color = await locator.evaluate((node) => getComputedStyle(node).backgroundColor);
  let alpha = 0;
  if (color.startsWith('rgba(')) {
    alpha = Number(color.match(/,\s*([\d.]+)\)$/)[1]);
  } else if (color.startsWith('rgb(')) {
    alpha = 1;
  }
  assert.ok(alpha >= minimum, `${color} alpha=${alpha}, required=${minimum}`);
}
for (const scheme of ['light', 'dark']) {
  for (const reduce of ['', '&reduce=1']) {
    test(`隐私屏像素遮挡 ${scheme} ${reduce}`, async () => {
      const page = await openPage(`privacy=1&scheme=${scheme}${reduce}`, 900);
      try {
        const cover = page.getByRole('dialog');
        await cover.waitFor();
        if (process.env.R27H_MUTATION === 'privacy') {
          await cover.evaluate((node) => {
            node.style.background = 'rgb(20 20 20 / 0.5)';
          });
        }
        await opaque(cover, 1);
        const first = await page.screenshot({ animations: 'disabled' });
        await page.locator('[data-private-content]').evaluate((node) => {
          node.style.background =
            'repeating-conic-gradient(yellow 0% 25%, blue 0% 50%) 0 0 / 40px 40px';
        });
        const second = await page.screenshot({ animations: 'disabled' });
        assert.ok(first.equals(second), '遮挡后像素必须与底图无关');
        // 正对照：移除遮挡后，两幅高对比底图必须能够区分。
        await cover.evaluate((node) => {
          node.style.visibility = 'hidden';
        });
        const uncovered = await page.screenshot();
        await page.locator('[data-private-content]').evaluate((node) => {
          node.style.background =
            'repeating-conic-gradient(red 0% 25%, cyan 0% 50%) 0 0 / 80px 80px';
        });
        assert.ok(!uncovered.equals(await page.screenshot()));
      } finally {
        await page.close();
      }
    });
  }
  for (const width of [420, 900, 1280]) {
    test(`轨迹单行与实色详情 ${scheme} ${width}`, async () => {
      const page = await openPage(`scheme=${scheme}`, width);
      try {
        const row = page.locator('[data-trajectory-ledger] button[data-lane="tool"]');
        await row.waitFor();
        if (process.env.R27H_MUTATION === 'row') {
          await page.addStyleTag({
            content:
              '[data-trajectory-ledger] button > span:last-child { grid-column: 2 !important; }',
          });
        }
        const rects = await row.evaluate((node) =>
          Array.from(node.children).map((child) => {
            const r = child.getBoundingClientRect();
            return { x: r.x, y: r.y, width: r.width, height: r.height };
          }),
        );
        assert.equal(rects.length, 3);
        const centers = rects.map((r) => r.y + r.height / 2);
        assert.ok(Math.max(...centers) - Math.min(...centers) < 4, JSON.stringify(rects));
        assert.ok(rects[1].x + rects[1].width <= rects[2].x + 1);
        const marks = page.locator('[data-timeline-record]');
        for (const mark of await marks.all()) {
          assert.ok(
            await mark.evaluate((node) => {
              const a = node.getBoundingClientRect();
              const b = node.parentElement.getBoundingClientRect();
              return a.left >= b.left - 1 && a.right <= b.right + 1 && a.height <= b.height + 1;
            }),
          );
        }
        await row.click();
        const detail = page.getByRole('complementary');
        await detail.waitFor();
        if (process.env.R27H_MUTATION === 'detail') {
          await detail.evaluate((node) => {
            node.style.background = 'transparent';
          });
        }
        await opaque(detail, 0.9);
        // 面板所有内容必须由自己的不透明面承载，不能穿过边界。
        const box = await detail.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1);
      } finally {
        await page.close();
      }
    });
  }
}
