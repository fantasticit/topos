/* global document, requestAnimationFrame -- 下面传给 page.evaluate 的回调在浏览器里执行 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/*
 * 初稿出图。Playwright 的位置由环境变量给（本仓没有把它装成直接依赖）：
 *
 *   PLAYWRIGHT_MODULE=<...>/node_modules/playwright node render-ux-v1.mjs
 */
const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
});
const source = new URL('ux-draft-v1.html', import.meta.url);

for (const scheme of ['light', 'dark']) {
  for (const part of ['a', 'b']) {
    await page.goto(`${source.href}?scheme=${scheme}&part=${part}`);
    // 等字体就绪并过两帧再截图：不等时实测偶发只画出页面的一部分。
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({
      path: fileURLToPath(new URL(`ux-draft-v1-${part}-${scheme}.png`, import.meta.url)),
      fullPage: true,
    });
  }
}

await browser.close();
