/**
 * S-APP-11..17 外部 Agent 界面迁移 UX 初稿的**现状基线**截图（真实 App 组件，不连宿主）。
 *
 * 用法：先在 packages/topos-app 下 `pnpm exec vite --port 5397 --strictPort --host 127.0.0.1`
 * 起开发服务器（离线夹具 gallery/external-*-preview.tsx，模拟数据），再
 * `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-external-agent-surfaces-baseline.mjs`。
 * 基线代码：分支 feat/plugin-hardcut-external-agent-ux @ bba5d974c。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const base = `http://127.0.0.1:${process.env.PORT ?? '5397'}/gallery`;
const out = (name) =>
  new URL(`ux-external-agent-surfaces-v1-baseline-${name}.png`, import.meta.url).pathname;

/** [文件名, 页面, 是否点开「Agent 运行」, 宽] */
const SHOTS = [
  ['mention', 'external-mentions-preview.html?', false, 1280],
  ['composer', 'external-agent-preview.html?view=status&status=running&', false, 1280],
  ['bound', 'external-agent-preview.html?view=authorization&', false, 1280],
  ['monitor', 'external-monitor-preview.html?', true, 1280],
  ['monitor-empty', 'external-monitor-preview.html?state=empty&', true, 1280],
  ['center', 'external-agent-preview.html?view=center&', false, 1280],
];
const NARROW = [
  ['mention', 'external-mentions-preview.html?', false],
  ['monitor', 'external-monitor-preview.html?', true],
];

async function shoot(browser, [name, path, openMonitor], scheme, narrow) {
  const page = await browser.newPage({
    viewport: narrow ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    deviceScaleFactor: narrow ? 2 : 1,
  });
  await page.goto(`${base}/${path}scheme=${scheme}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  if (openMonitor) {
    await page.click('[data-external-dock] button');
    await page.waitForTimeout(1200);
  }
  await page.screenshot({ path: out(`${name}-${narrow ? 'narrow' : scheme}`) });
  await page.close();
}

const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const shot of SHOTS) {
      await shoot(browser, shot, scheme, false);
    }
  }
  for (const shot of NARROW) {
    await shoot(browser, shot, 'light', true);
  }
} finally {
  await browser.close();
}
