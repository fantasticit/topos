/** S-APP-31 应用主题设置嵌入式 Surface UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('app-theme-settings-embedded-v1.html', import.meta.url).href;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [
    { name: 'light', width: 1280, height: 800 },
    { name: 'narrow-light', width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport });
    await page.goto(source, { waitUntil: 'networkidle' });
    await page.evaluate(() => globalThis.document.fonts.ready);
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (overflow) {
      throw new Error(`${viewport.name}：设计稿出现横向溢出`);
    }
    await page.screenshot({
      path: new URL(`ux-app-theme-settings-embedded-v1-${viewport.name}.png`, import.meta.url)
        .pathname,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
