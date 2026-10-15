/**
 * C8-6 成员历史卡（收尾时封存、回放里还原）的实现对照图（design §23.23）：App 的离线夹具
 * `gallery/member-history-impl.html` 用真 `TranscriptPane` 画三张封存描述符卡；视口与 C6 S-APP-19 现状
 * 基线那一页相同（1240 / 390、同样的页边距），供逐像素比对导轨那一段。
 *
 * 用法：在 packages/topos-app 下 `pnpm exec vite --port 5391 --strictPort --host 127.0.0.1`，再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-c8-member-history.mjs`。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(name, import.meta.url).pathname;
const ORIGIN = 'http://127.0.0.1:5391';
const VARIANTS = [
  ['light', false],
  ['dark', false],
  ['light', true],
  ['dark', true],
];

const browser = await chromium.launch();
try {
  for (const [scheme, narrow] of VARIANTS) {
    const page = await browser.newPage({
      viewport: narrow ? { width: 390, height: 1400 } : { width: 1240, height: 900 },
    });
    await page.goto(`${ORIGIN}/gallery/member-history-impl.html?scheme=${scheme}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-presentation-block="steps"]', { timeout: 30000 });
    await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
    await page.waitForTimeout(700);
    const name = narrow ? `narrow-${scheme}` : scheme;
    await page.screenshot({ path: out(`ux-c8-member-history-impl-${name}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
}
