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
    cacheDir: '/private/tmp/topos-r32-vite-cache',
    plugins: [react()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await playwright[process.env.R32_BROWSER ?? 'chromium'].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// 指挥沙箱外：node --test tools/r32-browser.test.mjs
// WebKit：R32_BROWSER=webkit node --test tools/r32-browser.test.mjs
for (const scheme of ['light', 'dark']) {
  for (const deviceScaleFactor of [1, 2, 3]) {
    test(`${scheme} DPR ${deviceScaleFactor}：所有身份图片等大铺满`, async () => {
      const page = await browser.newPage({
        deviceScaleFactor,
        viewport: { width: 900, height: 700 },
      });
      try {
        await page.goto(`${base}tools/r32-surface.html?scheme=${scheme}`);
        for (const surface of ['identity', 'sidebar', 'launchpad', 'transcript', 'picker']) {
          const image = page.locator(`[data-r32="${surface}"] img:visible`).first();
          await image.evaluate((img) => img.decode());
          const measured = await image.evaluate((img) => {
            const inner = img.getBoundingClientRect();
            const parent = img.parentElement;
            const outer = parent.getBoundingClientRect();
            const css = getComputedStyle(parent);
            return {
              image: [inner.x, inner.y, inner.width, inner.height],
              frame: [
                outer.x + parseFloat(css.borderLeftWidth),
                outer.y + parseFloat(css.borderTopWidth),
                parent.clientWidth,
                parent.clientHeight,
              ],
              natural: [img.naturalWidth, img.naturalHeight],
            };
          });
          measured.image.forEach((value, i) =>
            assert.ok(
              Math.abs(value - measured.frame[i]) < 0.1,
              `${surface} 包围盒偏差：${JSON.stringify(measured)}`,
            ),
          );
          assert.ok(
            measured.natural[0] >= measured.image[2] * deviceScaleFactor,
            `${surface} 原始像素不足`,
          );
        }
      } finally {
        await page.close();
      }
    });
  }
}
