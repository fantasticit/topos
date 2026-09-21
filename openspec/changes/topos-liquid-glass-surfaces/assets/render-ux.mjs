/* global document */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const chrome =
  process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const prototype = new URL('liquid-glass-surfaces.html', import.meta.url);
const dependencyManifest = process.env.TOPOS_DEPENDENCY_ROOT
  ? `${process.env.TOPOS_DEPENDENCY_ROOT}/packages/topos-app/package.json`
  : new URL('../../../../packages/topos-app/package.json', import.meta.url);
const require = createRequire(dependencyManifest);
const { chromium } = require('playwright');
const browser = await chromium.launch({ headless: true, executablePath: chrome });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const screens = [
  ['light', 'S1-light.png'],
  ['dark', 'S2-dark.png'],
  ['windows', 'S3-windows-refraction.png'],
  ['reduced', 'S4-reduced-transparency.png'],
  ['default-dark', 'S5-default-dark.png'],
  ['default-light', 'S6-default-light.png'],
];

for (const [screen, name] of screens) {
  await page.goto(`${prototype.href}?screen=${screen}`);
  await page.evaluate(() => document.fonts.ready);
  const size = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    clientHeight: document.documentElement.clientHeight,
    scrollHeight: document.documentElement.scrollHeight,
  }));
  if (size.scrollWidth > size.clientWidth || size.scrollHeight > size.clientHeight) {
    throw new Error(`${screen} 初稿溢出：${JSON.stringify(size)}`);
  }
  await page.screenshot({ path: fileURLToPath(new URL(name, import.meta.url)) });
}

await page.setViewportSize({ width: 1440, height: 900 });
await page.setContent(`<!doctype html><style>
  *{box-sizing:border-box}body{margin:0;background:#111;display:grid;grid-template-columns:720px 720px}
  img{display:block;width:720px;height:450px;object-fit:cover}
</style>${screens.map(([, name]) => `<img src="${new URL(name, import.meta.url).href}">`).join('')}`);
await page.screenshot({
  path: fileURLToPath(new URL('S0-overview.png', import.meta.url)),
});

await page.setContent(`<!doctype html><style>
  *{box-sizing:border-box}body{margin:0;background:#111;display:grid;grid-template-columns:720px 720px}
  img{display:block;width:720px;height:450px;object-fit:cover}
</style>${screens
  .slice(-2)
  .map(([, name]) => `<img src="${new URL(name, import.meta.url).href}">`)
  .join('')}`);
await page.screenshot({
  path: fileURLToPath(new URL('S5-default-overview.png', import.meta.url)),
});

await browser.close();
