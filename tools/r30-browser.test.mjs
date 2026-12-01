/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { listenR30Server, r30PageOptions, r30ViteConfig } from './r30-browser-support.mjs';

// 复用应用包已安装的 Vite/Playwright，不新增依赖；只在沙箱外启动。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
let server;
let browser;
let base;
before(async () => {
  server = await createServer(await r30ViteConfig());
  base = await listenR30Server(server);
  browser = await playwright[process.env.R30_BROWSER ?? 'chromium'].launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

// 指挥沙箱外运行：node --test tools/r30-browser.test.mjs
// 变异：R30_MUTATION=overlap / draft / expert，必须命中产品断言，启动失败不计。
// 这些用例渲染真实界面，事实与模型在控制面边界注入；不替代真实模型及原生验收。
async function pageFor(options = {}) {
  const page = await browser.newPage(r30PageOptions(options));
  page.on('pageerror', (error) => assert.fail(error.message));
  const query = new URLSearchParams(options);
  if (process.env.R30_MUTATION) {
    query.set('mutation', process.env.R30_MUTATION);
  }
  await page.goto(`${base}tools/r30-surface.html?${query}`);
  await page.locator('[data-fixture-ready]').waitFor();
  return page;
}
for (const scheme of ['light', 'dark']) {
  for (const width of [1200, 430]) {
    test(`简报来源、几何与输入保留 ${scheme} ${width}`, async () => {
      const page = await pageFor({ scheme, width: String(width) });
      try {
        await page.waitForFunction(
          () => document.querySelectorAll('[data-briefing-source]').length === 4,
        );
        const draft = page.locator('[data-task-draft]');
        await draft.fill('等待期间保留的任务');
        await page.locator('[data-briefing-refresh]').click();
        await page.waitForFunction(
          () => document.querySelector('[data-briefing]')?.getAttribute('aria-busy') === 'false',
        );
        assert.equal(await draft.inputValue(), '等待期间保留的任务');
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
        );
        const before = await page.locator('[data-briefing]').boundingBox();
        const input = await draft.boundingBox();
        assert.ok(before.y + before.height <= input.y + 1);
        const source = page.locator('[data-briefing-source]').first();
        await source.focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('[data-fixture-ready]').getAttribute('data-opened'), 's0');
      } finally {
        await page.close();
      }
    });
  }
}
for (const mode of ['model', 'failed', 'loading', 'empty']) {
  test(`降级状态仍可输入 ${mode}`, async () => {
    const page = await pageFor({ mode, width: '430' });
    try {
      const input = page.locator('[data-task-draft]');
      await input.fill('继续工作');
      assert.equal(await input.isEnabled(), true);
      if (mode === 'model') {
        await page.locator('[data-briefing-setup] button').click();
        await page.locator('[data-settings-shell]').waitFor({ state: 'visible' });
      }
      if (mode === 'failed') {
        await page.locator('[data-briefing-error]').waitFor();
      }
      if (mode === 'empty') {
        await page.locator('[data-briefing-empty]').waitFor();
      }
      assert.equal(await input.inputValue(), '继续工作');
    } finally {
      await page.close();
    }
  });
}
test('专家打开原会话且主身份不混入专家列表', async () => {
  const page = await pageFor({ case: 'experts', width: '430' });
  try {
    await page.getByRole('button', { name: '旧专家', exact: true }).click();
    assert.equal(
      await page.locator('[data-fixture-ready]').getAttribute('data-opened'),
      'original',
    );
    assert.equal(await page.getByRole('button', { name: '梅莉', exact: true }).count(), 0);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  } finally {
    await page.close();
  }
});
for (const old of ['remote', 'shared']) {
  test(`退役深链与设置关闭 ${old}`, async () => {
    const page = await pageFor({ case: 'settings', old, width: '430' });
    try {
      assert.equal(
        await page.locator('[data-settings-pane="remote"], [data-settings-pane="shared"]').count(),
        0,
      );
      assert.ok((await page.locator('[data-settings-pane][aria-current="page"]').count()) > 0);
      const search = page.getByRole('searchbox');
      await search.fill(old);
      assert.equal(await page.locator(`[data-settings-pane="${old}"]`).count(), 0);
      await search.fill('');
      await page.keyboard.press('Escape');
      await page.locator('[data-task-draft]').fill('返回后继续输入');
    } finally {
      await page.close();
    }
  });
}
