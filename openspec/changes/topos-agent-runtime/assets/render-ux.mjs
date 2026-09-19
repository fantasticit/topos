import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/*
 * 出图脚本。**Playwright 的位置由环境变量给**，与 `topos-agent-squad-ux/assets`
 * 那份同一形态：本仓没有把它装成直接依赖，写死路径会在别人机器上必然失败。
 *
 *   PLAYWRIGHT_MODULE=<...>/node_modules/playwright node render-ux.mjs
 */
const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
});
const mock = new URL('mock.html', import.meta.url);

for (const [screen, filename] of [
  ['runtime', 'ux-01-agent-runtime.png'],
  ['agents', 'ux-02-agent-page.png'],
  ['form', 'ux-03-agent-form.png'],
]) {
  await page.goto(`${mock.href}?screen=${screen}`);
  await page.screenshot({
    path: fileURLToPath(new URL(filename, import.meta.url)),
    fullPage: true,
  });
}

await browser.close();
