/**
 * S-EXT-01 Agent 运行时首屏与页边距 UX 初稿的确定性渲染。
 * `IMPL=1` 时从 127.0.0.1:5393 的 surface preview 截真实组件内容态。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const implementation = process.env.IMPL === '1';
const source = implementation
  ? 'http://127.0.0.1:5393/test/surface-preview/'
  : new URL('external-agent-runtime-readiness-v1.html', import.meta.url).href;

const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const state of implementation ? ['ready'] : ['loading', 'ready']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const query = implementation
        ? `?view=center&scheme=${scheme}`
        : `?scheme=${scheme}&state=${state}`;
      await page.goto(`${source}${query}`, { waitUntil: 'networkidle' });
      await page.evaluate(() => globalThis.document.fonts.ready);
      if (implementation) {
        await page.waitForSelector('[aria-label="Codex 程序路径"]');
      }
      const overflow = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      if (overflow) {
        throw new Error(`${scheme}/${state}：设计稿出现横向溢出`);
      }
      await page.screenshot({
        path: new URL(
          `ux-external-agent-runtime-readiness-v1-${implementation ? 'impl-' : ''}${state}-${scheme}.png`,
          import.meta.url,
        ).pathname,
      });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
