/* eslint-env browser, node */
/* eslint-disable no-console -- 设计夹具截图脚本，向终端报告生成结果 */
// 仅渲染本地设计夹具，不连接产品数据。
const {
  chromium,
} = require('../../../../../node_modules/.pnpm/playwright@1.62.1/node_modules/playwright');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../../../../..');
const states = ['list', 'empty', 'edit', 'delete', 'many', 'new', 'save-error', 'delete-error'];
(async () => {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const variant of ['a', 'b']) {
      for (const mode of ['light', 'dark', 'narrow']) {
        const page = await browser.newPage({
          viewport: { width: mode === 'narrow' ? 390 : 1100, height: 900 },
          deviceScaleFactor: 1,
          reducedMotion: 'reduce',
        });
        for (const state of [...states, 'motion']) {
          await page.goto(
            `${pathToFileURL(path.join(__dirname, 'index.html'))}?variant=${variant}&state=${state}&theme=${mode === 'light' ? 'light' : 'dark'}`,
          );
          await page.evaluate(() => document.fonts.ready);
          const layout = await page.evaluate(() => ({
            overflow: document.documentElement.scrollWidth > innerWidth,
            rows: document.querySelectorAll('.row').length,
            fields: document.querySelectorAll('textarea').length,
            background: getComputedStyle(document.body).backgroundColor,
          }));
          if (layout.overflow) {
            throw Error(`横向溢出 ${variant}/${mode}/${state}`);
          }
          if (state === 'many' && layout.rows !== 15) {
            throw Error('条目不足十五条');
          }
          const name = `r38-${variant}-${state}-${mode}.png`;
          await page.screenshot({
            path: path.join(root, 'openspec/changes/topos-desktop-ux-v6/assets', name),
            fullPage: true,
          });
          results.push({ name, ...layout });
        }
        await page.close();
      }
    }
    fs.writeFileSync(
      path.join(__dirname, 'capture-results.json'),
      JSON.stringify({ kind: '设计夹具截图，非产品或真机验收', screenshots: results }, null, 2),
    );
    console.log(`已生成 ${results.length} 张截图；横向溢出 0；多条目均为 15 条。`);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
