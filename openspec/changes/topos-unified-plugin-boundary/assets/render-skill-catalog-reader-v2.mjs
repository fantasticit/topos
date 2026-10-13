import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const source = new URL('skill-catalog-reader-v2.html', root);
const browser = await chromium.launch();
for (const shot of [
  { name: 'ux-skill-catalog-v2-light.png', width: 1440, height: 1000, query: 'theme=light' },
  { name: 'ux-skill-catalog-v2-dark.png', width: 1440, height: 1000, query: 'theme=dark' },
  { name: 'ux-skill-catalog-v2-narrow-light.png', width: 390, height: 844, query: 'theme=light' },
  {
    name: 'ux-skill-reader-v2-light.png',
    width: 1440,
    height: 1000,
    query: 'theme=light&view=detail',
  },
]) {
  const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height } });
  await page.goto(`${source.href}?${shot.query}`);
  await page.screenshot({ path: fileURLToPath(new URL(shot.name, root)), fullPage: true });
  await page.close();
}
await browser.close();
