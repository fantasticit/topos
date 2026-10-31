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
  viewport: { width: 1240, height: 900 },
  deviceScaleFactor: 2,
});
const prototype = new URL('prototype.html', import.meta.url);

for (const [screen, theme, filename] of [
  ['library', 'light', 'ux-01-library.png'],
  ['backfill', 'dark', 'ux-02-backfill.png'],
  ['add1', 'light', 'ux-03-add-provider.png'],
  ['add2', 'light', 'ux-04-add-models.png'],
  ['detail', 'light', 'ux-05-detail.png'],
  ['providers', 'dark', 'ux-06-providers.png'],
  ['states', 'light', 'ux-07-states.png'],
  ['narrow', 'light', 'ux-08-narrow.png'],
  ['motion', 'dark', 'ux-09-menu-motion.png'],
]) {
  await page.goto(`${prototype.href}?screen=${screen}&theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(filename, import.meta.url)),
    fullPage: true,
  });
}

await browser.close();
