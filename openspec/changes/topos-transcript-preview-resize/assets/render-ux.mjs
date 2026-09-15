/**
 * 初稿渲染。
 *
 * 亮暗两档**各出一张真图**：暗色由 `<html data-scheme="dark">` 得到，与产线同一个选择器
 * （`tokens.css` 的 `:root[data-scheme='dark']`）——在亮色页里画一块假的暗色区得到的不是
 * 真的暗色渲染（`rules/ux-design-principles.md` §6.2）。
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
    viewport: { width: 1200, height: 900 },
    deviceScaleFactor: 2,
  });
  await page.goto(new URL('draft.html', import.meta.url).href);
  // 这一句在浏览器里跑，`document` 是那边的全局。
  // eslint-disable-next-line no-undef
  await page.evaluate(
    (value) => document.documentElement.setAttribute('data-scheme', value),
    scheme,
  );
  await page.screenshot({
    path: fileURLToPath(new URL(`draft-${scheme}.png`, import.meta.url)),
    fullPage: true,
  });
  await page.close();
}

await browser.close();
