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
  await page.goto(`${source.href}?screen=list&theme=${theme}`);
  await page.evaluate(() => {
    const body = globalThis.document.querySelector('.body');
    const rows = [...globalThis.document.querySelectorAll('.row')];
    const card = rows[3];
    const message = card?.querySelector('.meta');
    if (body === null || card === undefined || message === null || message === undefined) {
      throw new Error('S-DR-01 初稿结构不完整');
    }
    for (const row of rows) {
      if (row !== card) {
        row.remove();
      }
    }
    card.querySelector('.tagcol')?.remove();
    const marker = globalThis.document.createElement('p');
    marker.textContent = 'S-DR-01 · 最低支持线预发布版 · 状态文案初稿（待确认）';
    marker.style.cssText = 'margin:18px 0 8px;color:var(--muted);font-size:12px';
    card.before(marker);
    message.textContent =
      '已启用，但已安装的 LibreOffice（26.2.0.0.beta1）尚未达到 26.2 正式版要求，渲染文档的功能不会出现。请从 LibreOffice 官网下载并安装 26.2 正式版或更高版本，安装完成后无需重启应用。';
    body.querySelector('.note')?.remove();
  });
  await page.screenshot({
    path: fileURLToPath(new URL(`ux-document-render-v2.1-prerelease-${theme}.png`, root)),
    fullPage: true,
  });
  await page.close();
}
await browser.close();
