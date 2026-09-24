import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = require.resolve('playwright', {
  paths: [fileURLToPath(new URL('../../../../packages/topos-app', import.meta.url))],
});
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1365, height: 1040 },
  deviceScaleFactor: 1,
});
await page.goto(new URL('ux-01-pet-library.html', import.meta.url).href);
await page.screenshot({
  path: fileURLToPath(new URL('ux-01-pet-library-dark.png', import.meta.url)),
  fullPage: true,
});
await browser.close();
