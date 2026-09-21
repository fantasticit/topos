import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/* 出图脚本。Playwright 的位置由环境变量给，与同目录别的 change 同一形态。 */
const require = createRequire(import.meta.url);
const mod = process.env.PLAYWRIGHT_MODULE;
if (mod === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(mod);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1180, height: 560 },
  deviceScaleFactor: 2,
});
const mock = new URL('mock.html', import.meta.url);
for (const [screen, file] of [
  ['compare', 'ux-01-loss.png'],
  ['proposal', 'ux-02-proposal.png'],
]) {
  await page.goto(`${mock.href}?screen=${screen}`);
  await page.screenshot({ path: fileURLToPath(new URL(file, import.meta.url)), fullPage: true });
}
await browser.close();
