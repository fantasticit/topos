/** S-APP-31 消息助理嵌入页面与全局弹层 UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('assistant-channels-global-overlay-v1.html', import.meta.url).href;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [
    { name: 'light', width: 1280, height: 800, scheme: 'light' },
    { name: 'dark', width: 1280, height: 800, scheme: 'dark' },
    { name: 'narrow-light', width: 390, height: 844, scheme: 'light' },
  ]) {
    const page = await browser.newPage({ viewport });
    await page.emulateMedia({ colorScheme: viewport.scheme });
    await page.goto(source, { waitUntil: 'networkidle' });
    await page.evaluate((scheme) => {
      globalThis.document.body.dataset.scheme = scheme;
      globalThis.document.documentElement.dataset.scheme = scheme;
    }, viewport.scheme);
    await page.evaluate(() => globalThis.document.fonts.ready);
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (overflow) {
      throw new Error(`${viewport.name}：设计稿出现横向溢出`);
    }
    await page.screenshot({
      path: new URL(`ux-assistant-channels-global-overlay-v1-${viewport.name}.png`, import.meta.url)
        .pathname,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
