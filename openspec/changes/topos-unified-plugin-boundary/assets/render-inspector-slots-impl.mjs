/**
 * S-APP-06 会话检视分区槽的实现截图（与 inspector-slots-v1.html 初稿逐帧对照）。
 *
 * 用法：先 `pnpm --filter @topos/app exec vite --port 5391 --strictPort` 起整壳预览
 *（gallery/app-preview.tsx，不连宿主），再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-inspector-slots-impl.mjs`。
 * 合成分区由 `gallery/inspector-section-preview.ts` 以 `?inspector=<档>` 注入目录，App 零改动。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(`ux-inspector-slots-v1-impl-${name}.png`, import.meta.url).pathname;
const base = `http://127.0.0.1:${process.env.PORT ?? '5391'}/app.html`;
const shots = [
  ['ready-light', '?inspector=ready', 1440],
  ['ready-dark', '?inspector=ready&scheme=dark', 1440],
  ['team-light', '?inspector=ready&team=1', 1440],
  ['loading-light', '?inspector=loading', 1440],
  ['loading-dark', '?inspector=loading&scheme=dark', 1440],
  ['failed-light', '?inspector=failed', 1440],
  ['failed-dark', '?inspector=failed&scheme=dark', 1440],
  ['disabled-light', '?inspector=disabled', 1440],
  ['disabled-dark', '?inspector=disabled&scheme=dark', 1440],
  ['narrow-light', '?inspector=failed', 390],
];

const browser = await chromium.launch({ headless: true });
try {
  for (const [name, query, width] of shots) {
    const narrow = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: narrow ? 844 : 900 },
      deviceScaleFactor: narrow ? 2 : 1,
    });
    await page.goto(base + query, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-inspector-toggle]', { timeout: 30000 });
    await page.waitForTimeout(1200);
    await page.click('[data-inspector-toggle]');
    await page.waitForSelector('[data-monitor-pane]', { timeout: 10000 });
    // `disabled` 档在 1.5 秒后停用插件，等它撤下分区并出现脚注。
    await page.waitForTimeout(name.startsWith('disabled') ? 2500 : 1200);
    if (
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      )
    ) {
      throw new Error(`${name}：出现横向溢出`);
    }
    const box = await page.locator('[data-preview-column]').boundingBox();
    await page.screenshot({
      path: out(name),
      ...(narrow || box === null ? {} : { clip: box }),
    });
    await page.close();
  }
} finally {
  await browser.close();
}
