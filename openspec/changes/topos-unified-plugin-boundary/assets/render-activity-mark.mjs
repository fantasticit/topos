/**
 * S-APP-07（U6 `mark`）/ S-APP-08（U7 `activity`）UX 初稿的确定性渲染。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-activity-mark.mjs
 * 设计图：渲染同目录 activity-mark-<VERSION>.html（直接 <link> 引真实 tokens.css）。
 * 现状基线：另需在 packages/topos-app 下 `pnpm exec vite --port 5392 --strictPort`，
 * 设 BASELINE=1 时截取 gallery/activity-mark-baseline.html（真实组件、不连宿主）。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const here = new URL('./', import.meta.url);
/** 设计稿版本：缺省 v2（替代 v1）；`VERSION=v1` 可重渲 v1 存档。现状基线文件名固定为 v1-baseline。 */
const version = process.env.VERSION ?? 'v2';
const source = new URL(`activity-mark-${version}.html`, import.meta.url);
const out = (name) => new URL(name, here).pathname;
const CAPTURES = [
  'mark',
  'mark-degrade',
  ...(version === 'v1' ? [] : ['fixes']),
  'activity',
  'activity-degrade',
  'activity-stack',
  'motion',
];

async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (overflow) {
    throw new Error(`${label}：设计稿出现横向溢出`);
  }
}

const browser = await chromium.launch({ headless: true });
try {
  if (process.env.BASELINE === '1') {
    for (const scheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 720 } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error));
      await page.goto(
        `http://127.0.0.1:5392/gallery/activity-mark-baseline.html?scheme=${scheme}`,
        {
          waitUntil: 'networkidle',
        },
      );
      await page.waitForSelector('[data-active-dock]', { timeout: 30000 });
      await page.waitForTimeout(800);
      if (errors.length > 0) {
        throw new Error(`现状夹具报错：${String(errors[0])}`);
      }
      await page
        .locator('[data-capture="cards"]')
        .screenshot({ path: out(`ux-activity-mark-v1-baseline-cards-${scheme}.png`) });
      await page
        .locator('[data-capture="dock"]')
        .screenshot({ path: out(`ux-activity-mark-v1-baseline-dock-${scheme}.png`) });
      await page.close();
    }
  }
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${source.href}?scheme=${scheme}`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    await assertNoOverflow(page, scheme);
    await page.screenshot({
      path: out(`ux-activity-mark-${version}-${scheme}.png`),
      fullPage: true,
    });
    for (const capture of CAPTURES) {
      await page
        .locator(`[data-capture="${capture}"]`)
        .screenshot({ path: out(`ux-activity-mark-${version}-${capture}-${scheme}.png`) });
    }
    await page.close();
  }
  for (const scheme of ['light', 'dark']) {
    const narrow = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    await narrow.goto(`${source.href}?scheme=${scheme}&narrow=1`);
    await narrow.evaluate(() => globalThis.document.fonts.ready);
    await assertNoOverflow(narrow, `窄窗口 ${scheme}`);
    await narrow.screenshot({
      path: out(`ux-activity-mark-${version}-narrow-${scheme}.png`),
      fullPage: true,
    });
    await narrow.close();
  }
} finally {
  await browser.close();
}
