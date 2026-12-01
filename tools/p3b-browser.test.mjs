/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';
import { settleR38Animations } from './r38-browser-support.mjs';

// 沙箱外：node --test tools/p3b-browser.test.mjs
// WebKit：P3B_BROWSER=webkit node --test tools/p3b-browser.test.mjs
// 覆盖（R01，对照 assets/s03-approval-v3-*.png）：执行方发起的审批卡在卡头标出请求方（品牌图标 + 名称）；
// 品牌图标查不到时只显示名称、不放占位图形；亮暗两档各只显示一张图；430 / 1100 宽、超长名字与最长类别
// 标题下不溢出、不压住审批模式；动作只有「允许一次」「取消审批」两个，键盘按此顺序可达、焦点可见、
// Enter 可作答；减少动态效果下卡片没有运行中的动画；平台主循环发起的卡片没有请求方标记（对照）。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.P3B_BROWSER ?? 'chromium';
const focusTraversalKey = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const artifacts =
  process.env.P3B_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p3b-${browserName}`);
const FIXTURE = 'packages/topos-app/test/p3b-approval-card.html';
const results = [];
let server;
let browser;
let base;

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p3b-vite-${browserName}`),
    optimizeDeps: { entries: [FIXTURE] },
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
  return page.locator('[data-permission-panel]').evaluate((panel) => {
    const box = (node) => {
      if (!node) {
        return null;
      }
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    const header = panel.querySelector('[data-permission-header]');
    const mark = header.querySelector('[data-request-requester]');
    const name = mark?.querySelector('[data-request-requester-name]');
    const mode = header.querySelector(':scope > span');
    const visibleIcons = mark
      ? [...mark.querySelectorAll('[data-brand-icon]')].filter(
          (node) => getComputedStyle(node).display !== 'none',
        )
      : [];
    // 标题文字（卡头 strong 里的文本节点）占了几行：请求方标记不应把标题挤成多行。
    const title = header.querySelector('strong');
    const tops = new Set();
    for (const node of title.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '') {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          tops.add(Math.round(rect.top));
        }
      }
    }
    return {
      titleLines: tops.size,
      overflow: document.documentElement.scrollWidth - innerWidth,
      panel: box(panel),
      header: box(header),
      mark: box(mark),
      name: box(name),
      mode: box(mode),
      category: header.getAttribute('data-permission-category'),
      icons: visibleIcons.map((node) => node.getAttribute('data-brand-icon')),
      anyGraphic: mark ? mark.querySelectorAll('img, svg').length : 0,
      footer: [...panel.querySelectorAll('footer button')].map(
        (button) =>
          ['confirm', 'cancel', 'reject'].find((kind) =>
            button.hasAttribute(`data-answer-${kind}`),
          ) ?? 'other',
      ),
      reject: panel.querySelectorAll('[data-answer-reject]').length,
      running: document
        .getAnimations()
        .filter((animation) => animation.playState === 'running')
        .map((animation) => animation.animationName ?? animation.constructor.name),
    };
  });
}

/** 从卡片根起按键盘顺序走，记下两个动作按钮被聚焦的先后，并确认焦点可见。 */
async function footerFocusOrder(page) {
  await page.locator('[data-composer-answer]').focus();
  const order = [];
  for (let step = 0; step < 24 && order.length < 2; step += 1) {
    await page.keyboard.press(focusTraversalKey);
    const at = await page.evaluate(() => {
      const node = document.activeElement;
      const kind =
        ['confirm', 'cancel', 'reject'].find(
          (action) => node?.hasAttribute(`data-answer-${action}`) === true,
        ) ?? null;
      if (kind === null) {
        return null;
      }
      const style = getComputedStyle(node);
      const ring =
        (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0) ||
        style.boxShadow !== 'none';
      return { kind, ring };
    });
    if (at !== null) {
      assert.equal(at.ring, true, `${at.kind} 获得焦点时应有可见焦点`);
      order.push(at.kind);
      await page.keyboard.press('Enter');
      const answer = await page.evaluate(() =>
        JSON.parse(document.documentElement.dataset.p3bAnswer ?? 'null'),
      );
      assert.equal(
        answer?.decision,
        at.kind === 'confirm' ? 'allowed-once' : 'cancelled',
        `${at.kind} 经 Enter 作答`,
      );
    }
  }
  return order;
}

function assertLayout(shape, { requester, icon, scheme }) {
  assert.ok(shape.overflow <= 1, `页面横向溢出 ${shape.overflow}`);
  assert.ok(
    shape.header.left >= shape.panel.left - 1 && shape.header.right <= shape.panel.right + 1,
    '卡头超出卡片',
  );
  assert.deepEqual(shape.footer, ['confirm', 'cancel'], '动作只应有允许一次与取消审批');
  assert.equal(shape.reject, 0, '不应出现拒绝本次');
  if (!requester) {
    assert.equal(shape.mark, null, '平台主循环发起的卡片不应有请求方标记');
    assert.equal(shape.category, null);
    return;
  }
  assert.equal(shape.titleLines, 1, '请求方标记不应把标题挤成多行');
  assert.ok(shape.mark && shape.mark.width > 0, '请求方标记应可见');
  assert.ok(shape.name && shape.name.width > 0, '请求方名称应可见');
  assert.ok(
    shape.mark.left >= shape.header.left - 1 && shape.mark.right <= shape.header.right + 1,
    '请求方标记超出卡头',
  );
  if (shape.mode && shape.mode.top < shape.mark.bottom && shape.mark.top < shape.mode.bottom) {
    assert.ok(shape.mark.right <= shape.mode.left + 1, '请求方标记压住审批模式');
  }
  if (icon) {
    assert.deepEqual(shape.icons, [scheme === 'dark' ? 'dark' : 'light']);
  } else {
    assert.equal(shape.anyGraphic, 0, '查不到品牌图标时不应放占位图形');
  }
}

function caseOf({ scheme, width, icon = true, long = false, category, main = false, reduce }) {
  return { scheme, width, icon, long, category, main, reduce };
}

const cases = [];
for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const icon of [true, false]) {
      for (const long of [false, true]) {
        cases.push(caseOf({ scheme, width, icon, long, category: 'command' }));
      }
    }
    cases.push(caseOf({ scheme, width, long: true, category: 'command-input', reduce: true }));
    cases.push(caseOf({ scheme, width, main: true }));
  }
}
for (const category of ['file-write', 'network', 'tool']) {
  cases.push(caseOf({ scheme: 'light', width: 430, long: true, category }));
}

for (const item of cases) {
  let variant = item.icon ? 'icon' : 'no-icon';
  if (item.main) {
    variant = 'main';
  }
  const name = [
    variant,
    item.scheme,
    String(item.width),
    item.category,
    item.long ? 'long' : '',
    item.reduce ? 'reduce' : '',
  ]
    .filter(Boolean)
    .join('-');
  test(`审批卡请求方标记 ${name}`, async () => {
    const context = await browser.newContext({
      viewport: { width: item.width, height: 760 },
      colorScheme: item.scheme,
      reducedMotion: item.reduce ? 'reduce' : 'no-preference',
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      const params = [
        `scheme=${item.scheme}`,
        item.icon ? 'icon' : '',
        item.long ? 'long' : '',
        item.category ? `category=${item.category}` : '',
        item.main ? 'main' : '',
      ]
        .filter(Boolean)
        .join('&');
      await page.goto(`${base}${FIXTURE}?${params}`);
      await page.locator('[data-permission-panel]').waitFor();
      await settleR38Animations(page);
      const shape = await geometry(page);
      assertLayout(shape, { requester: !item.main, icon: item.icon, scheme: item.scheme });
      if (!item.main) {
        assert.equal(shape.category, item.category);
      }
      if (item.reduce) {
        assert.deepEqual(shape.running, [], '减少动态效果下不应有运行中的动画');
      }
      await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
      assert.deepEqual(await footerFocusOrder(page), ['confirm', 'cancel']);
      assert.deepEqual(errors, []);
      results.push({ name, ok: true, shape });
    } catch (error) {
      results.push({ name, ok: false, error: String(error) });
      await page
        .screenshot({ path: path.join(artifacts, `${name}-failed.png`) })
        .catch(() => undefined);
      throw error;
    } finally {
      await context.close();
    }
  });
}
