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

// 沙箱外：node --test tools/p28-browser.test.mjs
// WebKit：P28_BROWSER=webkit node --test tools/p28-browser.test.mjs
// 覆盖（Q01 / N07；输入区底部的额度摘要 Q02 已于 2026-12-02 按用户要求移除）：
// - 菜单关闭：不问额度，页面上没有任何额度元素与百分比；
// - 有效快照：打开模型菜单后百分比只在该来源组头，组头额度不溢出组头、数字不被截断，没有快照的
//   来源组头不摆额度；
// - 替代态（尚未更新 / 暂不可用 / 不提供订阅额度）：额度读到之后组头仍不摆，页面任何地方都没有百分号；
// - 亮 / 暗 × 430 / 1100 × 标准 / 减少动态效果；减少动态效果下页面上不存在时长超过 1ms 的动画；
//   页面不横向溢出。截图与 results.json 落在 P28_ARTIFACT_DIR。
const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const browserName = process.env.P28_BROWSER ?? 'chromium';
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const artifacts =
  process.env.P28_ARTIFACT_DIR ?? path.join(os.tmpdir(), `topos-p28-${browserName}`);
const results = [];
let server;
let browser;
let base;

before(async () => {
  const config = await r34ViteConfig();
  server = await createServer({
    ...config,
    cacheDir: path.join(os.tmpdir(), `topos-p28-vite-${browserName}`),
    optimizeDeps: { entries: ['packages/topos-app/test/p28-quota.html'] },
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

/** 页面上可见、且自身文字含给定片段的元素个数（同一数字只许出现一处）。 */
async function visibleTextCount(page, fragment) {
  return page.evaluate((needle) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const owner = node.parentElement;
      if (
        owner &&
        node.textContent?.includes(needle) &&
        owner.getClientRects().length > 0 &&
        getComputedStyle(owner).visibility !== 'hidden'
      ) {
        count += 1;
      }
    }
    return count;
  }, fragment);
}

/** 夹具的假宿主每答一次额度就把次数记在根元素上。 */
const quotaCalls = (page) =>
  page.evaluate(() => Number(document.documentElement.dataset['p28QuotaCalls'] ?? '0'));

async function geometry(page) {
  return page.evaluate(() => {
    const box = (node) => {
      if (!node) {
        return null;
      }
      const r = node.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    const header = document.querySelector('[data-engine-source-group="source-a"] h3');
    const meter = header?.querySelector('[data-source-quota]') ?? null;
    const text = meter?.querySelector('[data-quota-percent]') ?? null;
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      header: box(header),
      meter: box(meter),
      meterTextClipped: text ? text.scrollWidth > text.clientWidth + 1 : null,
      otherGroupQuota:
        document.querySelector('[data-engine-source-group="source-b"] [data-source-quota]') !==
        null,
      quotaElements: document.querySelectorAll(
        '[data-source-quota], [data-quota-percent], [data-quota-bar], [data-quota-state]',
      ).length,
      longAnimations: document
        .getAnimations()
        .filter((one) => Number(one.effect?.getComputedTiming().duration) > 1).length,
    };
  });
}

async function openPage(name, query, options) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${base}packages/topos-app/test/p28-quota.html?${query}`);
  await page.locator('[data-composer-model]').waitFor();
  await settleR38Animations(page);
  return { page, errors, shot: (step) => path.join(artifacts, `${name}-${step}.png`) };
}

async function assertClosed({ page, shot }) {
  const closed = await geometry(page);
  await page.screenshot({ path: shot('closed') });
  assert.ok(closed.overflow <= 1, `页面横向溢出 ${closed.overflow}`);
  assert.equal(await quotaCalls(page), 0, '菜单关闭时不应读取额度');
  assert.equal(closed.quotaElements, 0, '菜单关闭时不应有任何额度元素');
  assert.equal(await visibleTextCount(page, '%'), 0, '菜单关闭时不应出现百分比');
  return closed;
}

async function openMenu(page) {
  await page.locator('[data-composer-model]').click();
  await page.locator('[data-engine-source-group="source-a"]').waitFor();
  await page.waitForFunction(() => document.documentElement.dataset['p28QuotaCalls'] === '1');
  await settleR38Animations(page);
}

async function runAvailable(opened, reduce) {
  const { page, shot } = opened;
  const closed = await assertClosed(opened);
  await openMenu(page);
  await page.locator('[data-engine-source-group="source-a"] [data-source-quota]').waitFor();
  const menu = await geometry(page);
  await page.screenshot({ path: shot('menu') });
  assert.ok(menu.overflow <= 1, `菜单打开后页面横向溢出 ${menu.overflow}`);
  assert.equal(await visibleTextCount(page, '64%'), 1, '菜单打开时百分比只在组头');
  assert.ok(
    menu.meter.left >= menu.header.left - 1 && menu.meter.right <= menu.header.right + 1,
    '组头额度溢出组头',
  );
  assert.equal(menu.meterTextClipped, false, '组头额度数字被截断');
  assert.equal(menu.otherGroupQuota, false, '没有快照的来源组头不应摆额度');
  if (reduce) {
    assert.equal(menu.longAnimations, 0, '减少动态效果下仍有动画');
  }
  return { closed, menu };
}

async function runReplacement(opened) {
  const { page, shot } = opened;
  const closed = await assertClosed(opened);
  await openMenu(page);
  const menu = await geometry(page);
  await page.screenshot({ path: shot('menu') });
  assert.equal(menu.quotaElements, 0, '替代态组头不应摆额度');
  assert.equal(await visibleTextCount(page, '%'), 0, '替代态不应出现百分比');
  return { closed, menu };
}

const cases = [];
for (const scheme of ['light', 'dark']) {
  for (const width of [430, 1100]) {
    for (const motion of ['standard', 'reduce']) {
      cases.push({ scheme, width, motion, state: 'available', long: false });
    }
    for (const state of ['stale', 'unavailable', 'not-subscription']) {
      cases.push({ scheme, width, motion: 'standard', state, long: false });
    }
  }
  cases.push({ scheme, width: 430, motion: 'standard', state: 'available', long: true });
}

for (const one of cases) {
  const name = `${one.scheme}-${one.width}-${one.motion}-${one.state}${one.long ? '-long' : ''}`;
  test(`来源额度 ${name}`, async () => {
    const reduce = one.motion === 'reduce';
    const query = [
      `scheme=${one.scheme}`,
      `state=${one.state}`,
      reduce ? 'motion=reduce' : '',
      one.long ? 'long' : '',
    ]
      .filter(Boolean)
      .join('&');
    const opened = await openPage(name, query, {
      viewport: { width: one.width, height: 720 },
      colorScheme: one.scheme,
      reducedMotion: reduce ? 'reduce' : 'no-preference',
    });
    try {
      const shape =
        one.state === 'available'
          ? await runAvailable(opened, reduce)
          : await runReplacement(opened);
      assert.deepEqual(opened.errors, []);
      results.push({ name, ok: true, shape });
    } catch (error) {
      results.push({ name, ok: false, error: String(error) });
      await opened.page.screenshot({ path: opened.shot('failed') }).catch(() => undefined);
      throw error;
    } finally {
      await opened.page.close();
    }
  });
}
