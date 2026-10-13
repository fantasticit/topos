/** S-APP-31 嵌入式插件界面等价恢复 UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('embedded-surface-parity-v1.html', import.meta.url).href;
const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const view of ['agents', 'automation']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`${source}?scheme=${scheme}&view=${view}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => globalThis.document.fonts.ready);
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      if (overflow) {
        throw new Error(`${scheme}/${view}：设计稿出现横向溢出`);
      }
      await page.screenshot({
        path: new URL(`ux-embedded-surface-parity-v1-${view}-${scheme}.png`, import.meta.url)
          .pathname,
      });
      await page.close();
    }
  }
  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await narrow.goto(`${source}?scheme=light&view=agents`, { waitUntil: 'networkidle' });
  await narrow.evaluate(() => globalThis.document.fonts.ready);
  const overflow = await narrow.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (overflow) {
    throw new Error('narrow/agents：设计稿出现横向溢出');
  }
  await narrow.screenshot({
    path: new URL('ux-embedded-surface-parity-v1-agents-narrow-light.png', import.meta.url)
      .pathname,
  });
  await narrow.close();
} finally {
  await browser.close();
}
