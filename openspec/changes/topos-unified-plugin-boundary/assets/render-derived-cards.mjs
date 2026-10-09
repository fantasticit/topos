/**
 * 硬切 C5 后续两项（design §23.17 子节）对照图的确定性渲染。
 *
 * 用法：在 packages/topos-app 下 `pnpm exec vite --port 5393 --strictPort`，再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-derived-cards.mjs`。夹具
 * gallery/derived-cards-draft.html（初稿）与 gallery/derived-cards-impl.html（`PHASE=impl`，实现验收）
 * 只渲染真实组件、不连宿主。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(name, import.meta.url).pathname;
const phase = process.env.PHASE === 'impl' ? 'impl' : 'draft';
const page = phase === 'impl' ? 'derived-cards-impl' : 'derived-cards-draft';

const browser = await chromium.launch({ headless: true });
try {
  for (const part of ['history', 'tools']) {
    for (const [scheme, narrow] of [
      ['light', false],
      ['dark', false],
      ['light', true],
      ['dark', true],
    ]) {
      const tab = await browser.newPage({
        viewport: narrow ? { width: 390, height: 1400 } : { width: 1240, height: 900 },
      });
      await tab.goto(
        `http://localhost:5393/gallery/${page}.html?part=${part}&scheme=${scheme}${narrow ? '&narrow=1' : ''}`,
        { waitUntil: 'networkidle' },
      );
      await tab.waitForSelector('[data-capture="after"] [data-row="view"]', { timeout: 30000 });
      await tab.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
      await tab.waitForTimeout(600);
      const suffix = narrow ? `narrow-${scheme}` : scheme;
      for (const capture of ['before', 'after']) {
        await tab
          .locator(`[data-capture="${capture}"]`)
          .screenshot({ path: out(`ux-c5-${part}-${phase}-${capture}-${suffix}.png`) });
      }
      await tab.close();
    }
  }
} finally {
  await browser.close();
}
