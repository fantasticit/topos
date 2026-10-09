/**
 * S-APP-09「工具卡吸收」对照图的确定性渲染（design §23.9 子节）。
 *
 * 用法：在 packages/topos-app 下 `pnpm exec vite --port 5392 --strictPort`，再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-tool-absorb.mjs`。夹具
 * gallery/tool-absorb-draft.html 只渲染真实组件、不连宿主。`PHASE=impl` 时输出实现验收图名。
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
const page = process.env.PAGE ?? 'tool-absorb-draft';

const browser = await chromium.launch({ headless: true });
try {
  for (const [scheme, narrow] of [
    ['light', false],
    ['dark', false],
    ['light', true],
    ['dark', true],
  ]) {
    const tab = await browser.newPage({
      viewport: narrow ? { width: 390, height: 900 } : { width: 1240, height: 520 },
    });
    await tab.goto(
      `http://127.0.0.1:5392/gallery/${page}.html?scheme=${scheme}${narrow ? '&narrow=1' : ''}`,
      { waitUntil: 'networkidle' },
    );
    await tab.waitForSelector('[data-capture="after"] [data-row="view"]', { timeout: 30000 });
    await tab.waitForTimeout(600);
    const suffix = narrow ? `narrow-${scheme}` : scheme;
    for (const capture of ['before', 'after']) {
      await tab
        .locator(`[data-capture="${capture}"]`)
        .screenshot({ path: out(`ux-tool-absorb-${phase}-${capture}-${suffix}.png`) });
    }
    await tab.close();
  }
} finally {
  await browser.close();
}
