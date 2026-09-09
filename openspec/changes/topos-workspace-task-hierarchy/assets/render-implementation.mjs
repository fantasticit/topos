import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const baseUrl = process.env.TOPOS_PREVIEW_URL ?? 'http://127.0.0.1:5173/app.html';
const output = (name) => fileURLToPath(new URL(name, import.meta.url));
const browser = await chromium.launch({ headless: true });

async function capture(name, query, viewport) {
  const page = await browser.newPage({ locale: 'zh-CN', viewport });
  await page.goto(`${baseUrl}${query}`, { waitUntil: 'domcontentloaded' });
  if (viewport.width > 700) {
    await page.locator('[data-workspace-groups="true"]').waitFor();
  }
  if (query.includes('library')) {
    await page.locator('[data-library-node="workspace"]').first().waitFor();
  }
  if (query.includes('menu')) {
    await page.locator('[data-sidebar-workspace-menu="ws-demo"]').click();
    await page.locator('[data-workspace-action="rename"]').waitFor();
    await page.waitForTimeout(250);
  }
  if (query.includes('create')) {
    await page.locator('[data-create-workspace="true"]').click();
    await page.locator('[data-workspace-create-modal]').waitFor();
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: output(name), fullPage: true });
  await page.close();
}

await capture('implementation-04-files-narrow.png', '?library&scheme=dark', {
  width: 600,
  height: 900,
});
await capture('implementation-01-sidebar.png', '', { width: 1440, height: 960 });
await capture('implementation-05-menu.png', '?menu', { width: 1440, height: 960 });
await capture('implementation-06-create.png', '?create', { width: 1440, height: 960 });
await capture('implementation-02-files.png', '?library', { width: 1440, height: 960 });
await capture('implementation-03-files-dark.png', '?library&scheme=dark', {
  width: 1440,
  height: 960,
});

await browser.close();
