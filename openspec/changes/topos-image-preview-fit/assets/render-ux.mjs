/* global document */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const chrome =
  process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const prototype = new URL('image-preview-fit.html', import.meta.url);
const manifest = new URL('../../../../packages/topos-app/package.json', import.meta.url);
const require = createRequire(manifest);
const { chromium } = require('playwright');
const browser = await chromium.launch({ headless: true, executablePath: chrome });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

for (const [scheme, file] of [
  ['light', 'P1-light.png'],
  ['dark', 'P2-dark.png'],
]) {
  await page.goto(`${prototype.href}?scheme=${scheme}`);
  await page.evaluate(() => document.fonts.ready);
  const size = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    clientHeight: document.documentElement.clientHeight,
    scrollHeight: document.documentElement.scrollHeight,
  }));
  if (size.clientWidth !== size.scrollWidth || size.clientHeight !== size.scrollHeight) {
    throw new Error(`${scheme} 初稿溢出：${JSON.stringify(size)}`);
  }
  await page.screenshot({ path: fileURLToPath(new URL(file, import.meta.url)) });
}

await browser.close();
