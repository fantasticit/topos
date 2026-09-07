/** 静态设计稿导出；不连接 Topos 宿主，不提交任何审批。 */
/* 下列只读全局仅用于 page.evaluate 的浏览器回调。 */
/* global document: readonly, getComputedStyle: readonly, innerWidth: readonly */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const modulePath = process.argv[2];
if (!modulePath) {
  throw new Error('请传入已安装的 Playwright 模块路径；本脚本不安装依赖。');
}
const { chromium } = require(modulePath);
const browser = await chromium.launch({
  headless: true,
  ...(process.argv[3] ? { executablePath: process.argv[3] } : {}),
});
const screens = [
  'ux-01-approval',
  'ux-02-overview',
  'ux-03-rules',
  'ux-04-audit',
  'ux-05-advanced',
  'ux-07-review-corrections',
  'ux-08-compact-approval',
  'ux-09-command-patterns',
  'ux-10-review-feedback',
  'ux-11-mode-scope',
];
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 1000 },
    deviceScaleFactor: 1,
  });
  page.on('pageerror', (error) => {
    throw error;
  });
  for (const screen of screens.filter((name) => !process.argv[4] || name === process.argv[4])) {
    await page.goto(new URL(`${screen}.html`, import.meta.url).href);
    await page.evaluate(() => document.fonts.ready);
    const clipped = await page.evaluate(() => {
      const board = document.querySelector('.board').getBoundingClientRect();
      return [document.documentElement, document.body].some(
        (element) =>
          getComputedStyle(element).overflowY === 'hidden' && element.clientHeight < board.height,
      );
    });
    if (clipped) {
      throw new Error(`${screen}: 画板被祖先容器裁剪，不能导出不完整图片。`);
    }
    await page
      .locator('.board')
      .screenshot({ path: fileURLToPath(new URL(`${screen}.png`, import.meta.url)) });
    process.stdout.write(
      `${screen}: ${JSON.stringify(await page.locator('.board').boundingBox())}\n`,
    );
  }
  if (!process.argv[4]) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(new URL('ux-01-approval.html', import.meta.url).href);
    await page.evaluate(() => {
      document.documentElement.dataset.scheme = 'dark';
    });
    await page.evaluate(() => document.fonts.ready);
    const sizes = await page.evaluate(() => ({
      viewport: innerWidth,
      content: document.documentElement.scrollWidth,
    }));
    if (sizes.content > sizes.viewport) {
      throw new Error(`窄窗口发生横向溢出：${JSON.stringify(sizes)}`);
    }
    await page
      .locator('.board')
      .screenshot({ path: fileURLToPath(new URL('ux-06-narrow-dark.png', import.meta.url)) });
    process.stdout.write(`ux-06-narrow-dark: ${JSON.stringify(sizes)}\n`);
  }
} finally {
  await browser.close();
}
