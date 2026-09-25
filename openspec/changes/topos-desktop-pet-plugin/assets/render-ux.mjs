import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = require.resolve('playwright', {
  paths: [fileURLToPath(new URL('../../../../packages/topos-app', import.meta.url))],
});
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
for (const [source, target, viewport] of [
  ['ux-01-pet-library.html', 'ux-01-pet-library-dark.png', { width: 1365, height: 1040 }],
  [
    'ux-02-standalone-pet-scale.html',
    'ux-02-standalone-pet-scale-dark.png',
    { width: 1365, height: 1500 },
  ],
  [
    'ux-03-pet-lifecycle-settings.html',
    'ux-03-pet-lifecycle-settings-dark.png',
    { width: 1365, height: 930 },
  ],
]) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(new URL(source, import.meta.url).href);
  await page.screenshot({
    path: fileURLToPath(new URL(target, import.meta.url)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
