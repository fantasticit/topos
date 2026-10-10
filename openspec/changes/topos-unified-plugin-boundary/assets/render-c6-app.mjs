/**
 * 硬切 C6 第二阶段（App，S-APP-19 … S-APP-21，design §23.21）对照图的确定性渲染。
 *
 * 用法：在 packages/topos-app 下 `pnpm exec vite --port 5391 --strictPort --host 127.0.0.1`，再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-c6-app.mjs`。`PHASE=baseline`（缺省）截现状与初稿，
 * `PHASE=impl` 截实现后同一组画面（文件名后缀 `-impl`）。夹具只渲染真实组件、不连宿主：
 *  - 成员卡现状：gallery/team-board-preview.html（`?trail=top` 演执行导轨退回顶层段的选项）；
 *  - 新增三态初稿：gallery/live-card-draft.html；
 *  - 检视列团队分区与输入区 `/` / `@`：整壳预览 app.html?team=1。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(name, import.meta.url).pathname;
const impl = process.env.PHASE === 'impl';
const suffix = impl ? '-impl' : '';
const ORIGIN = 'http://127.0.0.1:5391';
const VARIANTS = [
  ['light', false],
  ['dark', false],
  ['light', true],
  ['dark', true],
];
const nameOf = (scheme, narrow) => (narrow ? `narrow-${scheme}` : scheme);

async function quiet(page) {
  await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
  await page.waitForTimeout(700);
}

async function memberCards(browser) {
  for (const [scheme, narrow] of VARIANTS) {
    const page = await browser.newPage({
      viewport: narrow ? { width: 390, height: 1400 } : { width: 1240, height: 900 },
    });
    const query = scheme === 'dark' ? '?dark=1' : '';
    await page.goto(`${ORIGIN}/gallery/team-board-preview.html${query}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector(impl ? '[data-live-instance="ready"]' : '[data-team-board]', {
      timeout: 30000,
    });
    await quiet(page);
    await page.screenshot({
      path: out(`ux-c6-member-cards-baseline-${nameOf(scheme, narrow)}${suffix}.png`),
      fullPage: true,
    });
    await page.close();
  }
  if (!impl) {
    const page = await browser.newPage({ viewport: { width: 1240, height: 900 } });
    await page.goto(`${ORIGIN}/gallery/team-board-preview.html?trail=top`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-team-board]', { timeout: 30000 });
    await quiet(page);
    await page.screenshot({ path: out('ux-c6-member-cards-trail-top-light.png'), fullPage: true });
    await page.close();
  }
}

async function liveCardDraft(browser) {
  for (const [scheme, narrow] of VARIANTS) {
    const page = await browser.newPage({
      viewport: narrow ? { width: 390, height: 1400 } : { width: 1240, height: 900 },
    });
    await page.goto(
      `${ORIGIN}/gallery/live-card-draft.html?scheme=${scheme}${narrow ? '&narrow=1' : ''}`,
      { waitUntil: 'networkidle' },
    );
    await page.waitForSelector('[data-capture="disabled"]', { timeout: 30000 });
    await quiet(page);
    for (const state of ['loading', 'failed', 'disabled']) {
      await page
        .locator(`[data-capture="${state}"]`)
        .screenshot({ path: out(`ux-c6-live-card-draft-${state}-${nameOf(scheme, narrow)}.png`) });
    }
    await page.close();
  }
}

async function openApp(browser, scheme, narrow) {
  const page = await browser.newPage({
    viewport: narrow ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  await page.goto(`${ORIGIN}/app.html?team=1${scheme === 'dark' ? '&scheme=dark' : ''}`, {
    waitUntil: 'networkidle',
  });
  await page.waitForSelector('[data-inspector-toggle]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  return page;
}

async function teamSection(browser) {
  for (const [scheme, narrow] of VARIANTS) {
    const page = await openApp(browser, scheme, narrow);
    await page.click('[data-inspector-toggle]');
    await page.waitForSelector('[data-monitor-pane]', { timeout: 10000 });
    await page.waitForTimeout(impl ? 2500 : 900);
    await quiet(page);
    const box = await page.locator('[data-preview-column]').boundingBox();
    await page.screenshot({
      path: out(`ux-c6-team-section-baseline-${nameOf(scheme, narrow)}${suffix}.png`),
      ...(narrow || box === null ? {} : { clip: box }),
    });
    await page.close();
  }
}

async function composer(browser) {
  for (const [key, label] of [
    ['/', 'slash'],
    ['@', 'at'],
  ]) {
    for (const [scheme, narrow] of VARIANTS) {
      const page = await openApp(browser, scheme, narrow);
      const editor = page.locator('[data-composer] [contenteditable="true"]');
      await editor.click();
      await page.keyboard.type(key, { delay: 60 });
      await page.waitForTimeout(1200);
      await quiet(page);
      const box = await page.locator('[data-composer]').boundingBox();
      const menu = await page
        .locator(label === 'at' ? '[data-at-menu]' : '[data-slash-menu], [role="listbox"]')
        .first()
        .boundingBox();
      const top = Math.max(0, Math.min(box?.y ?? 0, menu?.y ?? 0) - 8);
      const left = Math.max(0, Math.min(box?.x ?? 0, menu?.x ?? 0) - 8);
      const right = Math.max(
        (box?.x ?? 0) + (box?.width ?? 0),
        (menu?.x ?? 0) + (menu?.width ?? 0),
      );
      await page.screenshot({
        path: out(`ux-c6-composer-${label}-baseline-${nameOf(scheme, narrow)}${suffix}.png`),
        clip: {
          x: left,
          y: top,
          width: Math.min(right + 8, narrow ? 390 : 1440) - left,
          height: (box?.y ?? 0) + (box?.height ?? 0) + 8 - top,
        },
      });
      await page.close();
    }
  }
}

const browser = await chromium.launch({ headless: true });
try {
  await memberCards(browser);
  if (!impl) {
    await liveCardDraft(browser);
  }
  await teamSection(browser);
  await composer(browser);
} finally {
  await browser.close();
}
