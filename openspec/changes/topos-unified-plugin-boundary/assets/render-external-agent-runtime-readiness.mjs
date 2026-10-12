/** S-EXT-01 Agent 运行时首屏与页边距 UX 初稿的确定性渲染。 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('external-agent-runtime-readiness-v1.html', import.meta.url);

const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const state of ['loading', 'ready']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`${source.href}?scheme=${scheme}&state=${state}`);
      await page.evaluate(() => globalThis.document.fonts.ready);
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      if (overflow) {
        throw new Error(`${scheme}/${state}：设计稿出现横向溢出`);
      }
      await page.screenshot({
        path: new URL(
          `ux-external-agent-runtime-readiness-v1-${state}-${scheme}.png`,
          import.meta.url,
        ).pathname,
      });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
