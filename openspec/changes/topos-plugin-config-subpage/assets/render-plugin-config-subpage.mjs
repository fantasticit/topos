import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const source = new URL('plugin-config-subpage-v1.html', root);
const shots = [
  ['list', 'light', 1152, 760, 'plugin-list'],
  ['list', 'dark', 1152, 760, 'plugin-list'],
  ['assistants', 'light', 1152, 760, 'sub-assistants'],
  ['assistants', 'dark', 1152, 760, 'sub-assistants'],
  ['mcp', 'light', 1152, 760, 'sub-mcp'],
  ['mcp', 'dark', 1152, 760, 'sub-mcp'],
  ['model', 'light', 1152, 760, 'sub-model-only'],
  ['narrow-list', 'light', 430, 820, 'narrow-list'],
  ['narrow-sub', 'light', 430, 820, 'narrow-sub'],
  ['narrow-sub', 'dark', 430, 820, 'narrow-sub'],
  ['sidebar', 'light', 1152, 560, 'sidebar-before-after'],
  ['sidebar', 'dark', 1152, 560, 'sidebar-before-after'],
];
const browser = await chromium.launch();
for (const [screen, theme, width, height, name] of shots) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${source.href}?screen=${screen}&theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-plugin-config-subpage-v1-${name}-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
