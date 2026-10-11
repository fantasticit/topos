/**
 * S-APP-29「内置插件」卡名称下不再显示包级标识（D1）UX 初稿的确定性渲染。
 *
 * 用法：在 packages/topos-app 下 `pnpm exec vite --port 5397 --strictPort --host 127.0.0.1`
 * 起整壳预览（gallery/app-preview.tsx，真实 App 组件、不连宿主），再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-d1-capability-card.mjs`。
 *
 * 现状：截「插件」页内置插件一组的真身。目标：同一屏上只去掉名称下那一行包级标识
 * （`[data-capability] header` 标题列的第二行），其余一个像素都不动——这正是本次改动的全部。
 * 两张截图并排合成一张「现状 / 目标」对照图。
 *
 * `IMPL=1`：界面实现之后截实现真身（不删任何节点），输出 `ux-d1-capability-card-impl-*.png`
 * 作「实现验收」，与上面的「设计」图对照；实现后若仍找得到名称下第二行即报错。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(name, import.meta.url).pathname;
const origin = process.env.PREVIEW_ORIGIN ?? 'http://127.0.0.1:5397';
const WIDE = { width: 1440, height: 1800 };
const NARROW = { width: 390, height: 4200 };
const IMPL = process.env.IMPL === '1';

/** 实现验收：名称下不应再有第二行。 */
async function implShot(browser, scheme, viewport, name) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(`${origin}/app.html?route=plugins&scheme=${scheme}`);
  await page.waitForSelector('[data-capability]');
  await page.evaluate(() => globalThis.document.fonts.ready);
  await noOverflow(page, `${scheme} ${String(viewport.width)} 实现`);
  const stray = await page.evaluate(
    () =>
      [...globalThis.document.querySelectorAll('[data-capability] header')].filter(
        (header) => (header.children[1]?.children.length ?? 0) > 1,
      ).length,
  );
  if (stray > 0) {
    throw new Error(`实现后仍有 ${String(stray)} 张卡在名称下多一行`);
  }
  await page
    .locator('[data-capability-group]')
    .first()
    .screenshot({ path: out(name) });
  await page.close();
}

async function noOverflow(page, label) {
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (overflow) {
    throw new Error(`${label}：出现横向溢出`);
  }
}

/** 内置插件一组的区域截图（PNG 字节）。 */
async function groupShot(page) {
  const group = page.locator('[data-capability-group]').first();
  await group.scrollIntoViewIfNeeded();
  return group.screenshot();
}

async function capture(browser, scheme, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(`${origin}/app.html?route=plugins&scheme=${scheme}`);
  await page.waitForSelector('[data-capability]');
  await page.evaluate(() => globalThis.document.fonts.ready);
  await noOverflow(page, `${scheme} ${String(viewport.width)}`);
  const before = await groupShot(page);
  const removed = await page.evaluate(() => {
    let count = 0;
    for (const header of globalThis.document.querySelectorAll('[data-capability] header')) {
      const title = header.children[1];
      if (title !== undefined && title.children.length === 2) {
        title.children[1].remove();
        count += 1;
      }
    }
    return count;
  });
  if (removed === 0) {
    throw new Error('没有找到名称下的包级标识行');
  }
  await noOverflow(page, `${scheme} ${String(viewport.width)} 目标`);
  const after = await groupShot(page);
  await page.close();
  return { before, after };
}

async function compose(browser, shots, scheme, name, width) {
  const page = await browser.newPage({ viewport: { width, height: 600 }, deviceScaleFactor: 1 });
  const dark = scheme === 'dark';
  const img = (bytes) => `data:image/png;base64,${bytes.toString('base64')}`;
  await page.setContent(`<!doctype html><html><body style="margin:0;padding:24px;background:${
    dark ? '#141414' : '#f5f5f4'
  };color:${dark ? '#e7e5e4' : '#292524'};font:14px/1.5 -apple-system,'PingFang SC',sans-serif">
    <h1 style="font-size:16px;margin:0 0 4px">S-APP-29 「插件」页内置插件卡：名称下不再显示包级标识（初稿 v1，${scheme}）</h1>
    <p style="margin:0 0 16px;opacity:.75">只删名称下第二行（例：@fixture/plugin-foundation）；说明、状态、原因、模型与开关不变。</p>
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start">
      <figure style="margin:0"><figcaption style="margin-bottom:8px;font-weight:600">现状</figcaption><img src="${img(shots.before)}"></figure>
      <figure style="margin:0"><figcaption style="margin-bottom:8px;font-weight:600">目标</figcaption><img src="${img(shots.after)}"></figure>
    </div></body></html>`);
  await page.screenshot({ path: out(name), fullPage: true });
  await page.close();
}

const browser = await chromium.launch();
try {
  if (IMPL) {
    await implShot(browser, 'light', WIDE, 'ux-d1-capability-card-impl-light.png');
    await implShot(browser, 'dark', WIDE, 'ux-d1-capability-card-impl-dark.png');
    await implShot(browser, 'light', NARROW, 'ux-d1-capability-card-impl-narrow-light.png');
  } else {
    for (const scheme of ['light', 'dark']) {
      await compose(
        browser,
        await capture(browser, scheme, WIDE),
        scheme,
        `ux-d1-capability-card-v1-${scheme}.png`,
        2400,
      );
    }
    await compose(
      browser,
      await capture(browser, 'light', NARROW),
      'light',
      'ux-d1-capability-card-v1-narrow-light.png',
      900,
    );
  }
} finally {
  await browser.close();
}
