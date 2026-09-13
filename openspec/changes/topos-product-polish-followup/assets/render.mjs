/* global document */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(
  new URL('../../../../packages/topos-app/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const browser = await chromium.launch({
  headless: true,
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${new URL('prototype.html', import.meta.url).href}`);
  await page.evaluate(
    (value) => document.documentElement.setAttribute('data-scheme', value),
    scheme,
  );
  await page.screenshot({ path: fileURLToPath(new URL(`polish-${scheme}.png`, import.meta.url)) });
  await page.close();
}
await browser.close();
