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
    cacheDir: '/private/tmp/topos-r29-vite-cache',
    plugins: [react()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await playwright[process.env.R29_BROWSER ?? 'chromium'].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// 指挥沙箱外：node --test tools/r29-browser.test.mjs
// WebKit：R29_BROWSER=webkit node --test tools/r29-browser.test.mjs
// 变异：R29_MUTATION=shift / overlap / inbox，必须命中各自的几何断言。
async function sample(page) {
  return page.locator('[data-session]').evaluateAll((rows) => {
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        ...(node.matches('time') ? { text: node.textContent, dateTime: node.dateTime } : {}),
        style: {
          display: css.display,
          flex: css.flex,
          padding: css.padding,
          gap: css.gap,
          fontFamily: css.fontFamily,
          fontSize: css.fontSize,
          fontWeight: css.fontWeight,
          boxSizing: css.boxSizing,
          overflow: css.overflow,
          transform: css.transform,
        },
      };
    };
    const ancestors = new Set();
    rows.forEach((row) => {
      for (let p = row; p; p = p.parentElement) {
        ancestors.add(p);
      }
    });
    return {
      rows: rows.map((row) => ({
        id: row.dataset.session,
        boxes: Object.fromEntries([
          ['row', rect(row)],
          ...[...row.querySelectorAll('[data-session-label], [data-session-source], time')].map(
            (node) => {
              let column = 'source';
              if (node.matches('time')) {
                column = 'time';
              } else if (node.hasAttribute('data-session-label')) {
                column = 'label';
              }
              return [column, rect(node)];
            },
          ),
        ]),
      })),
      overflow: [...ancestors].map((node) => ({
        client: node.clientWidth,
        scroll: node.scrollWidth,
        left: node.scrollLeft,
      })),
    };
  });
}
function stable(before, after, state) {
  assert.deepEqual(
    before.rows.map((row) => row.id),
    after.rows.map((row) => row.id),
  );
  const changes = [];
  before.rows.forEach((row, index) => {
    const nextRow = after.rows[index];
    assert.deepEqual(Object.keys(row.boxes), Object.keys(nextRow.boxes));
    for (const [column, box] of Object.entries(row.boxes)) {
      const next = nextRow.boxes[column];
      for (const metric of ['x', 'width']) {
        if (Math.abs(box[metric] - next[metric]) > 0.5) {
          changes.push({
            row: row.id,
            column,
            metric,
            delta: next[metric] - box[metric],
            before: box,
            after: next,
          });
        }
      }
    }
  });
  assert.equal(changes.length, 0, `${state}: 行列几何变化\n${JSON.stringify(changes, null, 2)}`);
  after.overflow.forEach((box, ancestor) => {
    assert.equal(box.left, 0, `${state}: 祖先${ancestor}横向滚动 ${JSON.stringify(box)}`);
    assert.ok(box.scroll <= box.client, `${state}: 祖先${ancestor}内容溢出 ${JSON.stringify(box)}`);
  });
}
for (const scheme of ['light', 'dark']) {
  for (const width of [220, 260]) {
    for (const dpr of [1, 2, 3]) {
      for (const touch of [false, true]) {
        test(`列表四态几何与头像 ${scheme} ${width}px DPR=${dpr} touch=${touch}`, async () => {
          const page = await browser.newPage({
            viewport: { width: 800, height: 700 },
            deviceScaleFactor: dpr,
            hasTouch: touch,
            isMobile: touch,
            reducedMotion: 'reduce',
          });
          page.on('pageerror', (error) => assert.fail(error.message));
          try {
            await page.goto(`${base}tools/r29-surface.html?scheme=${scheme}&width=${width}`);
            await page.locator('[data-fixture-ready]').waitFor();
            const rows = page.locator('[data-session]');
            await rows.first().waitFor();
            await page.locator('[data-session="inbox-2"]').waitFor();
            if (process.env.R29_MUTATION === 'inbox') {
              await page
                .locator('[data-r29-inbox] [data-task-view-style]')
                .evaluate((node) => node.style.setProperty('--session-row-action-space', '36px'));
            }
            const before = await sample(page);
            await rows.nth(1).hover();
            stable(before, await sample(page), '工作区 hover');
            await rows.nth(1).click();
            await page.locator('[data-session="inbox-2"]').waitFor();
            if (process.env.R29_MUTATION === 'shift') {
              await rows.nth(1).evaluate((row) => {
                row.style.transform = 'translateX(-14px)';
              });
            }
            stable(before, await sample(page), '工作区 selected');
            await rows.nth(1).focus();
            await page.keyboard.press('Tab');
            stable(before, await sample(page), '工作区 keyboard');
            const time = rows.nth(1).locator('time');
            assert.ok(await time.isVisible(), '粗指针模式时间也必须持续可见');
            const action = rows.nth(1).locator('..').locator('button[data-archive-session]');
            if (process.env.R29_MUTATION === 'overlap') {
              await time.evaluate((node) => {
                node.style.transform = 'translateX(36px)';
              });
            }
            const t = await time.boundingBox(),
              a = await action.boundingBox();
            assert.ok(
              t && a && t.x + t.width <= a.x + 0.5,
              `时间不可被动作遮住 ${JSON.stringify({ time: t, action: a })}`,
            );
            const all = await rows.evaluateAll((nodes) =>
              nodes.map((node) => ({
                id: node.dataset.session,
                source: Boolean(node.querySelector('[data-session-source]')),
              })),
            );
            all.forEach((one) =>
              assert.equal(
                one.source,
                one.id.startsWith('inbox-') || Number(one.id.split('-')[1]) % 3 !== 0,
              ),
            );
            for (const id of ['inbox-0', 'inbox-1', 'inbox-2']) {
              const inboxRow = page.locator(`[data-session="${id}"]`);
              await inboxRow.hover();
              stable(before, await sample(page), `${id} hover`);
              await inboxRow.click();
              await page.locator('[data-session="inbox-2"]').waitFor();
              await inboxRow.focus();
              await page.keyboard.press('Tab');
              stable(before, await sample(page), `${id} selected/keyboard`);
              const timeBox = await inboxRow.locator('time').boundingBox();
              const actionsBox = await inboxRow
                .locator('..')
                .locator('[data-session-actions]')
                .boundingBox();
              assert.ok(
                timeBox && actionsBox && timeBox.x + timeBox.width <= actionsBox.x + 0.5,
                `${id} 收件箱双动作区不可覆盖时间 ${JSON.stringify({ time: timeBox, actions: actionsBox })}`,
              );
            }
            for (const age of [17 * 3600000 + 5 * 60000, 59 * 60000 + 30000, 30000, 8 * 86400000]) {
              await page.locator('[data-r29-time-age]').selectOption(String(age));
              await page.locator(`[data-r29-age="${age}"]`).waitFor();
              stable(before, await sample(page), `时间内容更新 age=${age}`);
              const clipped = await rows.locator('time').evaluateAll((nodes) =>
                nodes
                  .filter((node) => node.scrollWidth > node.clientWidth)
                  .map((node) => ({
                    row: node.closest('[data-session]').dataset.session,
                    clientWidth: node.clientWidth,
                    scrollWidth: node.scrollWidth,
                  })),
              );
              assert.deepEqual(clipped, [], '固定时间格必须完整容纳相对时间及日期');
            }
            const image = page.locator('[data-avatar] img');
            await image.evaluate((img) => img.decode());
            const geometry = await image.evaluate((img) => {
              const outer = img.parentElement.getBoundingClientRect(),
                inner = img.getBoundingClientRect();
              const canvas = document.createElement('canvas');
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0);
              const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
              return {
                outer: [outer.width, outer.height],
                inner: [inner.width, inner.height],
                opaque: [...pixels].filter((_, i) => i % 4 === 3).every((value) => value === 255),
              };
            });
            assert.deepEqual(
              geometry.inner,
              geometry.outer,
              '图片一次铺满框，自定义头像也不额外缩放',
            );
            assert.ok(geometry.opaque, '内置资源不含透明露底像素');
          } finally {
            await page.close();
          }
        });
      }
    }
  }
}
