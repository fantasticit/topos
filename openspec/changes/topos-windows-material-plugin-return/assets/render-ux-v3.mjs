import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/*
 * S3 初稿出图。Playwright 的位置由环境变量给（本仓没有把它装成直接依赖）：
 *
 *   PLAYWRIGHT_MODULE=<...>/node_modules/playwright node render-ux-v3.mjs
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
const source = new URL('ux-draft-v3.html', import.meta.url);

for (const scheme of ['light', 'dark']) {
  await page.goto(`${source.href}?scheme=${scheme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-draft-v3-${scheme}.png`, import.meta.url)),
    fullPage: true,
  });
}

await browser.close();
