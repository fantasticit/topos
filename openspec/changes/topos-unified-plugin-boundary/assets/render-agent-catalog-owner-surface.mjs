/** S-TEAM-01 智能体 owner surface 目录与组建弹层 UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('agent-catalog-owner-surface-v1.html', import.meta.url).href;
const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const view of ['agents', 'teams', 'modal']) {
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
        path: new URL(`ux-agent-catalog-owner-surface-v1-${view}-${scheme}.png`, import.meta.url)
          .pathname,
      });
      await page.close();
    }
  }
  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await narrow.goto(`${source}?scheme=light&view=modal`, { waitUntil: 'networkidle' });
  await narrow.evaluate(() => globalThis.document.fonts.ready);
  const overflow = await narrow.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (overflow) {
    throw new Error('narrow/modal：设计稿出现横向溢出');
  }
  await narrow.screenshot({
    path: new URL('ux-agent-catalog-owner-surface-v1-modal-narrow-light.png', import.meta.url)
      .pathname,
  });
  await narrow.close();
} finally {
  await browser.close();
}
