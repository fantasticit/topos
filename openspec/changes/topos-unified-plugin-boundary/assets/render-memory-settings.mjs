/**
 * S-MEMORY-01 记忆设置页放置方案对比 UX 初稿的确定性渲染。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-memory-settings.mjs
 * 设计图：渲染同目录 memory-settings-surface-v1.html（引真实 tokens.css）。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('memory-settings-surface-v1.html', import.meta.url);
const out = (name) => new URL(name, import.meta.url).pathname;

const WIDE = [
  'a-pane',
  'a-edit',
  'a-disabled',
  'a-failed',
  'b-card',
  'b-modal',
  'b-disabled',
  'motion',
];
const NARROW = ['a-pane', 'a-edit', 'b-modal'];

async function shoot(browser, frame, scheme, narrow) {
  const page = await browser.newPage({
    viewport: narrow ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    deviceScaleFactor: narrow ? 2 : 1,
  });
  await page.goto(`${source.href}?frame=${frame}&scheme=${scheme}${narrow ? '&narrow=1' : ''}`);
  await page.evaluate(() => globalThis.document.fonts.ready);
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (overflow && frame !== 'motion') {
    throw new Error(`${frame}/${scheme}${narrow ? '/narrow' : ''}：设计稿出现横向溢出`);
  }
  const suffix = narrow ? 'narrow' : scheme;
  await page.screenshot({
    path: out(`ux-memory-settings-v1-${frame}-${suffix}.png`),
    fullPage: true,
  });
  await page.close();
}

const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const frame of WIDE) {
      await shoot(browser, frame, scheme, false);
    }
  }
  for (const frame of NARROW) {
    await shoot(browser, frame, 'light', true);
  }
} finally {
  await browser.close();
}
