import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ headless: true });
for (const theme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const source = pathToFileURL(resolve(here, 'browser-tab-v1.html')).href;
  await page.goto(`${source}?theme=${theme}`);
  await page.screenshot({ path: resolve(here, `browser-tab-v1-${theme}.png`) });
  await page.close();
}
await browser.close();
