import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const source = new URL('skill-list-embedded-v1.html', root);
const browser = await chromium.launch();
for (const shot of [
  { name: 'ux-skill-list-embedded-v1-light.png', width: 1440, height: 1000, theme: 'light' },
  { name: 'ux-skill-list-embedded-v1-dark.png', width: 1440, height: 1000, theme: 'dark' },
  { name: 'ux-skill-list-embedded-v1-narrow-light.png', width: 390, height: 844, theme: 'light' },
]) {
  const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height } });
  await page.goto(`${source.href}?theme=${shot.theme}`);
  await page.screenshot({ path: fileURLToPath(new URL(shot.name, root)), fullPage: true });
  await page.close();
}
await browser.close();
