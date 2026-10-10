/**
 * C8-6 执行导轨 B1 的实现对照图（design §23.23）：成员卡**实现真身**（Team 的 `member-cards` 界面，
 * 执行导轨由外部运行时交回的过程经本插件真实折叠出口并进卡里），与 C6 初稿 S-APP-19 的现状基线
 * （`ux-c6-member-cards-baseline-*.png`，迁移前 App 转录渲染器画的同一组成员）逐像素对照。
 *
 * 用法：在 packages/topos-plugin-team 下 `pnpm exec vite --config vite.preview.config.ts --port 5392
 * --strictPort --host 127.0.0.1`，再 `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-c8-member-trail.mjs`。
 * 宽屏取基线里卡片那一列的宽度（880），窄窗口取基线 390 视口里卡片的宽度（242）；字体平滑取浏览器
 * 缺省（`smoothing=off`），与基线那页预览（没有外观设置）同一档。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(name, import.meta.url).pathname;
const TEAM_ORIGIN = 'http://127.0.0.1:5392';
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
      viewport: narrow ? { width: 242, height: 1400 } : { width: 880, height: 900 },
    });
    await page.goto(
      `${TEAM_ORIGIN}/test/surface-preview/?view=cards&scheme=${scheme}&smoothing=off`,
      {
        waitUntil: 'networkidle',
      },
    );
    await page.waitForSelector('[data-member-trail-rows]', { timeout: 30000 });
    await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
    await page.waitForTimeout(700);
    const name = narrow ? `narrow-${scheme}` : scheme;
    await page.screenshot({ path: out(`ux-c8-member-trail-impl-${name}.png`), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
}
