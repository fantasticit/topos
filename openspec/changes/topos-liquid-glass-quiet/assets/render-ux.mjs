/* global document */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const chrome =
  process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const prototype = new URL('prototype.html', import.meta.url);
const require = createRequire(
  new URL('../../../../packages/topos-app/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const browser = await chromium.launch({ headless: true, executablePath: chrome });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

for (const scheme of ['light', 'dark']) {
  const output = fileURLToPath(new URL(`ux-${scheme}.png`, import.meta.url));
  await page.goto(`${prototype.href}?scheme=${scheme}`);
  await page.evaluate(() => document.fonts.ready);
  const width = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  if (width.scroll > width.client) {
    throw new Error(`${scheme} 初稿横向溢出：${width.scroll} > ${width.client}`);
  }
  await page.screenshot({ path: output });
}

await browser.close();
