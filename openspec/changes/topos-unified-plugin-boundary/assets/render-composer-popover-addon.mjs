/**
 * S-APP-09（输入框工具条浮层扩展，U13 / 硬切 C1）UX 初稿的确定性渲染。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-composer-popover-addon.mjs
 * 设计图：渲染同目录 composer-popover-addon-v1.html（直接 <link> 引真实 tokens.css）。
 * 现状基线 `ux-composer-popover-addon-v1-baseline-*.png` 由真实组件截取（见 design §23.11）。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const here = new URL('./', import.meta.url);
const source = new URL('composer-popover-addon-v1.html', import.meta.url);
const out = (name) => new URL(name, here).pathname;
const CAPTURES = ['closed', 'open', 'states', 'absent', 'motion'];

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
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${source.href}?scheme=${scheme}`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    await assertNoOverflow(page, scheme);
    for (const capture of CAPTURES) {
      await page
        .locator(`[data-capture="${capture}"]`)
        .screenshot({ path: out(`ux-composer-popover-addon-v1-${capture}-${scheme}.png`) });
    }
    await page.close();
    const narrow = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    await narrow.goto(`${source.href}?scheme=${scheme}&narrow=1`);
    await narrow.evaluate(() => globalThis.document.fonts.ready);
    await assertNoOverflow(narrow, `窄窗口 ${scheme}`);
    await narrow
      .locator('[data-capture="open"]')
      .screenshot({ path: out(`ux-composer-popover-addon-v1-narrow-${scheme}.png`) });
    await narrow.close();
  }
} finally {
  await browser.close();
}
