/*
 * 实现验收渲染。**与初稿渲染分开，产物前缀也分开**（`implemented-` 对 `ux-`）：
 * `control/rules/ux-design-workflow.md` 要求实现截图标「实现验收」、初稿标「设计」，两者不能混淆。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-implementation.mjs
 *
 * 关键在**取 `variant=before`**：那一侧不叠 `after.css`，渲染的纯粹是
 * `packages/topos-app/src/shared/theme/liquid-glass.css` 本身。改造落地之后，
 * 它应当与初稿的 `ux-after-*.png` 一致——这条一致性就是「实现忠于设计」的判据。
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
 * `css=live` 取 src 里的真实文件，`variant=before` 不叠 after.css——
 * 渲染的因此纯粹是 packages/topos-app/src/shared/theme/liquid-glass.css 本身。
 */
const pageUrl = (scheme) => `${prototype.href}?css=live&variant=before&scheme=${scheme}`;

const browser = await chromium.launch({ headless: true });

const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } });
for (const scheme of ['dark', 'light']) {
  await desktop.goto(pageUrl(scheme));
  await desktop.waitForTimeout(320);
  await desktop.screenshot({ path: shotPath(`implemented-${scheme}`) });
}
await desktop.close();

const narrow = await browser.newPage({ viewport: { width: 430, height: 860 } });
for (const scheme of ['dark', 'light']) {
  await narrow.goto(pageUrl(scheme));
  await narrow.waitForTimeout(320);
  await narrow.screenshot({ path: shotPath(`implemented-${scheme}-430`) });
}
await narrow.close();

/** 边缘厚度：与初稿同一张卡片、同一放大倍数，好逐像素比。 */
const detail = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 3,
});
await detail.goto(pageUrl('dark'));
await detail.waitForTimeout(320);
await detail
  .locator('.ant-card')
  .nth(1)
  .screenshot({ path: shotPath('implemented-edge') });
await detail.close();

await browser.close();
