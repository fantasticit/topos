/**
 * 把本目录三份初稿源（`.html`）截成图。
 *
 * 档位一律走 **URL 片段**（`#dark` / `#narrow`），由页内脚本自己接住并写回
 * `<html>` 上的 data 属性——与产线同一个选择器。不在这里事后改属性：那只改得动 CSS，
 * 改不动页内已经跑完的那段渲染（`control/rules/ux-design-principles.md` §6.2 要的是**真图**，
 * 不是在亮色页里画一块假的暗色区）。
 *
 * 跑法：
 *   PLAYWRIGHT_MODULE=<仓库>/node_modules/.pnpm/playwright@<版本>/node_modules/playwright \
 *   PLAYWRIGHT_BROWSERS_PATH=~/Library/Caches/ms-playwright \
 *   node render-ux.mjs
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);

const SHOTS = [
  { source: 'border-formula.html#light', out: 'border-formula-light.png', width: 1420 },
  { source: 'border-formula.html#dark', out: 'border-formula-dark.png', width: 1420 },
  { source: 'translucent-panel.html', out: 'translucent-panel.png', width: 1420 },
  { source: 'hero-composition.html#wide', out: 'hero-composition-wide.png', width: 1420 },
  { source: 'hero-composition.html#narrow', out: 'hero-composition-narrow.png', width: 1000 },
];

const browser = await chromium.launch({ headless: true });

for (const shot of SHOTS) {
  const page = await browser.newPage({
    viewport: { width: shot.width, height: 900 },
    deviceScaleFactor: 2,
  });
  await page.goto(new URL(shot.source, import.meta.url).href);
  await page.screenshot({
    path: fileURLToPath(new URL(shot.out, import.meta.url)),
    fullPage: true,
  });
  await page.close();
}

await browser.close();
