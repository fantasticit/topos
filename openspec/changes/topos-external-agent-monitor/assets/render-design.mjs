import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(
  new URL('../../../../packages/topos-app/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const [name, width, dark] of [
    ['light', 1280, false],
    ['dark', 1280, true],
    ['narrow', 430, false],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    await page.goto(new URL(`monitor-design.html${dark ? '?dark' : ''}`, import.meta.url).href);
    await page.screenshot({
      path: fileURLToPath(new URL(`ux-${name}.png`, import.meta.url)),
      fullPage: true,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
