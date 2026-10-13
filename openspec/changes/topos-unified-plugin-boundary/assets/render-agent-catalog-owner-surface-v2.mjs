/** S-TEAM-02 智能体卡片目录与详情弹层 UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('agent-catalog-owner-surface-v2.html', import.meta.url).href;
const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const view of ['agents', 'teams', 'detail']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`${source}?scheme=${scheme}&view=${view}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => globalThis.document.fonts.ready);
      if (
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
        )
      ) {
        throw new Error(`${scheme}/${view}：横向溢出`);
      }
      await page.screenshot({
        path: new URL(`ux-agent-catalog-owner-surface-v2-${view}-${scheme}.png`, import.meta.url)
          .pathname,
      });
      await page.close();
    }
  }
  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await narrow.goto(`${source}?scheme=light&view=detail`, { waitUntil: 'networkidle' });
  if (
    await narrow.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    )
  ) {
    throw new Error('narrow/detail：横向溢出');
  }
  await narrow.screenshot({
    path: new URL('ux-agent-catalog-owner-surface-v2-detail-narrow-light.png', import.meta.url)
      .pathname,
  });
} finally {
  await browser.close();
}
