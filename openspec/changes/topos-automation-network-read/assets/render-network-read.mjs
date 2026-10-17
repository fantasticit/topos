import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const version = process.env.DRAFT_VERSION ?? 'v1';
const source = new URL(`network-read-${version}.html`, root);
const shots = [
  ['editor-off', 'light', 1240, 900],
  ['editor-off', 'dark', 1240, 900],
  ['editor-on', 'light', 1240, 900],
  ['editor-on', 'dark', 1240, 900],
  ['cards', 'light', 1240, 420],
  ['cards', 'dark', 1240, 420],
  ['drawer', 'light', 1240, 420],
  ['drawer', 'dark', 1240, 420],
  ['narrow', 'light', 430, 900],
];
const browser = await chromium.launch();
for (const [screen, theme, width, height] of shots) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${source.href}?screen=${screen}&theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-network-read-${version}-${screen}-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
