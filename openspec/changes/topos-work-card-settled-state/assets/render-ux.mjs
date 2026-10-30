import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
const prototype = new URL('prototype.html', import.meta.url);

for (const [theme, width] of [
  ['light', 1100],
  ['dark', 1100],
]) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 2 });
  await page.goto(`${prototype.href}?theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-01-card-states-${theme}.png`, import.meta.url)),
    fullPage: true,
  });
  await page.close();
}

await browser.close();
