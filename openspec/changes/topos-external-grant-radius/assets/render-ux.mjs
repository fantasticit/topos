/**
 * 初稿渲染。
 *
 * 亮暗两档**各出一张真图**：暗色由 `<html data-scheme="dark">` 得到，与产线
 * `tokens.css` 的 `:root[data-scheme='dark']` 同一个选择器（`ux-design-principles` §6.2）。
 *
 * 用法：
 *
 * ```
 * PLAYWRIGHT_MODULE="$PWD/node_modules/.pnpm/playwright@1.62.1/node_modules/playwright" \
 *   node openspec/changes/topos-external-grant-radius/assets/render-ux.mjs
 * ```
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });

for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 900 },
    deviceScaleFactor: 2,
  });
  await page.goto(new URL('draft.html', import.meta.url).href);
  /*
   * 这一句在浏览器里跑，`document` 是那边的全局。块形式包住：prettier 会把这次调用折成
   * 多行，而 `-next-line` 只管紧挨着的那一行（隔壁 change 的脚本被门禁拦下过）。
   */
  /* eslint-disable no-undef */
  await page.evaluate(
    (value) => document.documentElement.setAttribute('data-scheme', value),
    scheme,
  );
  /* eslint-enable no-undef */
  await page.screenshot({
    path: fileURLToPath(new URL(`draft-${scheme}.png`, import.meta.url)),
    fullPage: true,
  });
  await page.close();
}

await browser.close();
