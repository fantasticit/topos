import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// 用法：PLAYWRIGHT_MODULE=<仓内 playwright 目录> node render-web-config.mjs
const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const version = process.env.DRAFT_VERSION ?? 'v1.1';
const source = new URL(`web-config-${version}.html`, root);
const shots = [
  ['card', 'light', 1152, 760],
  ['card', 'dark', 1152, 760],
  ['sub-default', 'light', 1152, 760],
  ['sub-default', 'dark', 1152, 760],
  ['sub-configured', 'light', 1152, 760],
  ['sub-configured', 'dark', 1152, 760],
  ['sub-problems', 'light', 1152, 760],
  ['sub-problems', 'dark', 1152, 760],
  ['sub-other', 'light', 1152, 760],
  ['sub-other', 'dark', 1152, 760],
  ['sub-confirmed', 'light', 1152, 760],
  ['sub-confirmed', 'dark', 1152, 760],
  ['states', 'light', 1152, 760],
  ['states', 'dark', 1152, 760],
  ['narrow', 'light', 430, 900],
  ['chat', 'light', 1152, 760],
  ['chat', 'dark', 1152, 760],
  ['chat-states', 'light', 1152, 760],
  ['chat-states', 'dark', 1152, 760],
];
const browser = await chromium.launch();
for (const [screen, theme, width, height] of shots) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${source.href}?screen=${screen}&theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-web-config-${version}-${screen}-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
