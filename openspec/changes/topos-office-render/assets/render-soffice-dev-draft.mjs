import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const root = new URL('.', import.meta.url);
const source = new URL('document-render-v2.html', root);
const browser = await chromium.launch();
for (const theme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1152, height: 760 } });
  await page.goto(`${source.href}?screen=sub-ok&theme=${theme}`);
  await page.evaluate(() => {
    const body = globalThis.document.querySelector('.body');
    const version = globalThis.document.querySelector('.status.ok .what');
    const executable = globalThis.document.querySelector('.status.ok .why');
    if (body === null || version === null || executable === null) {
      throw new Error('S-DR-02 初稿结构不完整');
    }
    const marker = globalThis.document.createElement('p');
    marker.textContent = 'S-DR-02 · v2.1 · 开发版状态初稿（待确认；路径为示例）';
    marker.style.cssText = 'margin:0 0 18px;color:var(--muted);font-size:12px';
    body.prepend(marker);
    version.textContent = '已找到 LibreOffice 26.8.0.0.alpha0（开发版）';
    executable.textContent = '/usr/local/bin/soffice';
  });
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-document-render-v2.1-dev-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
