import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = path.dirname(new URL(import.meta.url).pathname);
const source = path.join(root, 'app-theme-catalog-v2.html');
const browser = await chromium.launch({ headless: true });

for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 760 },
    deviceScaleFactor: 1,
  });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto(pathToFileURL(source).href);
  if (scheme === 'dark') {
    await page.evaluate(() => {
      const style = globalThis.document.documentElement.style;
      style.setProperty('--background', '240 6% 11%');
      style.setProperty('--foreground', '240 6% 96%');
      style.setProperty('--muted', '240 5% 20%');
      style.setProperty('--card', '240 5% 15%');
      style.setProperty('--border', '240 5% 28%');
    });
  }
  await page.screenshot({
    path: path.join(root, `ux-app-theme-catalog-v2-${scheme}.png`),
    fullPage: true,
  });
  await page.close();
}

await browser.close();
