/**
 * S-APP-06 会话检视分区槽 UX 初稿的确定性渲染。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-inspector-slots.mjs
 * 设计图：渲染同目录 inspector-slots-v1.html（引真实 tokens.css）。
 * 现状对照：另需 `pnpm --filter @topos/app exec vite --port 5391 --strictPort` 起整壳预览
 *（gallery/app-preview.tsx，不连宿主），设 BASELINE=1 时截取真实 App 的检视列。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const here = new URL('./', import.meta.url);
const source = new URL('inspector-slots-v1.html', import.meta.url);
const out = (name) => new URL(name, here).pathname;

const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    await page.goto(`${source.href}?scheme=${scheme}`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (overflow) {
      throw new Error(`${scheme}：设计稿出现横向溢出`);
    }
    await page.screenshot({ path: out(`ux-inspector-slots-v1-${scheme}.png`), fullPage: true });
    for (const state of ['loading', 'failed', 'disabled']) {
      await page
        .locator(`[data-capture="${state}"]`)
        .screenshot({ path: out(`ux-inspector-slots-v1-${state}-${scheme}.png`) });
    }
    await page.close();
  }
  const narrow = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  });
  await narrow.goto(`${source.href}?scheme=light&narrow=1`);
  await narrow.evaluate(() => globalThis.document.fonts.ready);
  const narrowOverflow = await narrow.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (narrowOverflow) {
    throw new Error('窄窗口：设计稿出现横向溢出');
  }
  await narrow.screenshot({ path: out('ux-inspector-slots-v1-narrow.png'), fullPage: true });
  await narrow.close();

  if (process.env.BASELINE === '1') {
    const shots = [
      ['team-light', '?team=1', { width: 1440, height: 900 }],
      ['team-dark', '?team=1&scheme=dark', { width: 1440, height: 900 }],
      ['tasks-light', '', { width: 1440, height: 900 }],
      ['tasks-dark', '?scheme=dark', { width: 1440, height: 900 }],
      ['narrow-light', '?team=1', { width: 390, height: 844 }],
    ];
    for (const [name, query, viewport] of shots) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
      await page.goto(`http://127.0.0.1:5391/app.html${query}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-inspector-toggle]', { timeout: 30000 });
      await page.waitForTimeout(1200);
      await page.click('[data-inspector-toggle]');
      await page.waitForSelector('[data-monitor-pane]', { timeout: 10000 });
      await page.waitForTimeout(900);
      const box = await page.locator('[data-preview-column]').boundingBox();
      if (box === null) {
        throw new Error(`${name}：没有找到检视列`);
      }
      const clip = name.startsWith('narrow') ? undefined : box;
      await page.screenshot({
        path: out(`ux-inspector-slots-v1-baseline-${name}.png`),
        ...(clip === undefined ? {} : { clip }),
      });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
