/** S-APP-36 记忆／轨迹弹窗连续表面 UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('plugin-overlay-continuous-surface-v1.html', import.meta.url).href;
const browser = await chromium.launch({ headless: true });
try {
  for (const frame of [
    { name: 'memory-light', width: 1280, height: 800, scheme: 'light', view: 'memory' },
    { name: 'trajectory-dark', width: 1280, height: 800, scheme: 'dark', view: 'trace' },
  ]) {
    const page = await browser.newPage({ viewport: frame });
    await page.emulateMedia({ colorScheme: frame.scheme });
    await page.goto(source, { waitUntil: 'networkidle' });
    await page.evaluate(({ scheme, view }) => {
      globalThis.document.documentElement.dataset.scheme = scheme;
      globalThis.document.body.dataset.scheme = scheme;
      globalThis.document.body.dataset.view = view;
    }, frame);
    await page.evaluate(() => globalThis.document.fonts.ready);
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (overflow) {
      throw new Error(`${frame.name}：设计稿出现横向溢出`);
    }
    await page.screenshot({
      path: new URL(`ux-plugin-overlay-continuous-surface-v1-${frame.name}.png`, import.meta.url)
        .pathname,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
