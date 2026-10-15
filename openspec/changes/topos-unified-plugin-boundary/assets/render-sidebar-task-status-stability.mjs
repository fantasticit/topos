import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const source = new URL('sidebar-task-status-stability-v1.html', root);
const browser = await chromium.launch();
for (const theme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 620 } });
  await page.goto(`${source.href}?theme=${theme}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-sidebar-task-status-stability-v1-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
