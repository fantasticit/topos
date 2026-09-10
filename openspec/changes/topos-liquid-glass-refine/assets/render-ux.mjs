/*
 * 液态玻璃改造初稿的渲染脚本。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-ux.mjs
 *
 * 与仓库既有初稿脚本（topos-workspace-task-hierarchy/assets/render-ux.mjs）同一形态：
 * Playwright 模块由环境变量指定，变体与配色由 **URL 查询参数**交给页面自己去设——
 * 不走 `page.evaluate`，那样脚本里会出现浏览器全局对象，本仓 ESLint 直接拒收。
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);

const prototype = new URL('prototype.html', import.meta.url);
const shotPath = (name) => fileURLToPath(new URL(`${name}.png`, import.meta.url));
/*
 * **初稿一律跑归档的基线 CSS**（`css=baseline`）：初稿要能被任何人原样复现，
 * 而 src 里那份会随实现改动，跑它渲染出来的「现状」早就不是现状了。
 */
const pageUrl = (variant, scheme) =>
  `${prototype.href}?css=baseline&variant=${variant}&scheme=${scheme}`;

const browser = await chromium.launch({ headless: true });

/** 桌面 1440×900：现状与方案 × 亮暗，四张。 */
const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
for (const variant of ['before', 'after']) {
  for (const scheme of ['dark', 'light']) {
    await desktop.goto(pageUrl(variant, scheme));
    await desktop.waitForTimeout(320);
    await desktop.screenshot({ path: shotPath(`ux-${variant}-${scheme}`) });
  }
}
await desktop.close();

/** 窄窗口 430px：只看方案在两种模式下站不站得住。 */
const narrow = await browser.newPage({ viewport: { width: 430, height: 860 } });
for (const scheme of ['dark', 'light']) {
  await narrow.goto(pageUrl('after', scheme));
  await narrow.waitForTimeout(320);
  await narrow.screenshot({ path: shotPath(`ux-after-${scheme}-430`) });
}
await narrow.close();

/**
 * 边缘细节：3 倍像素密度下单独截「需要你确认」那张卡片。
 *
 * 「细描边做出厚度」这条改造在 1440 全图上看不出来——顶部高光与底部暗边各只有
 * 1 个 CSS 像素。不放大就等于没有证据，而没有证据的改造项无法验收。
 */
const detail = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 3,
});
for (const variant of ['before', 'after']) {
  await detail.goto(pageUrl(variant, 'dark'));
  await detail.waitForTimeout(320);
  await detail
    .locator('.ant-card')
    .nth(1)
    .screenshot({ path: shotPath(`ux-edge-${variant}`) });
}
await detail.close();

await browser.close();
