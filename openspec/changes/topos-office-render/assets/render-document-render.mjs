import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const version = process.env.DRAFT_VERSION ?? 'v2';
const source = new URL(`document-render-${version}.html`, root);
const shots = [
  ['list', 'light', 1152, 760],
  ['list', 'dark', 1152, 760],
  ['sub-missing', 'light', 1152, 760],
  ['sub-missing', 'dark', 1152, 760],
  ['sub-invalid', 'light', 1152, 760],
  ['sub-ok', 'light', 1152, 760],
  ['preview', 'light', 1152, 760],
  ['preview', 'dark', 1152, 760],
  ['narrow', 'light', 430, 900],
];
const browser = await chromium.launch();
for (const [screen, theme, width, height] of shots) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${source.href}?screen=${screen}&theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-document-render-${version}-${screen}-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
