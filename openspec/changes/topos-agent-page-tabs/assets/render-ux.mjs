import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/* 出图脚本。Playwright 的位置由环境变量给，与同目录别的 change 同一形态。 */
const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1180, height: 760 },
  deviceScaleFactor: 2,
});
const mock = new URL('mock.html', import.meta.url);

for (const [screen, filename] of [
  ['agents', 'ux-01-agents-tab.png'],
  ['runtime', 'ux-02-runtime-tab.png'],
]) {
  await page.goto(`${mock.href}?screen=${screen}`);
  await page.screenshot({
    path: fileURLToPath(new URL(filename, import.meta.url)),
    fullPage: true,
  });
}

await browser.close();
