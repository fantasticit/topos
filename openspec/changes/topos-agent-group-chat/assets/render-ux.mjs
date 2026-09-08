import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 1,
});
const prototype = new URL('prototype.html', import.meta.url);

await page.goto(prototype.href);
await page.screenshot({
  path: fileURLToPath(new URL('ux-01-group-chat.png', import.meta.url)),
  fullPage: true,
});

await browser.close();
