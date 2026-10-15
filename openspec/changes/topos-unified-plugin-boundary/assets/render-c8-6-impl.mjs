/**
 * 硬切 C8-6（design §23.15 S-APP-11 … S-APP-17）**实现真身**对照截图的确定性渲染。
 *
 * 用法：
 *  - packages/topos-app 下 `pnpm exec vite --port 5391 --strictPort --host 127.0.0.1`
 *    （平台新增态：gallery/c8-states-impl.html）；
 *  - packages/topos-plugin-external-agent 下 `pnpm exec vite --config vite.preview.config.ts --port 5393
 *    --strictPort --host 127.0.0.1`（本插件自己的界面：/test/surface-preview/?view=…）；
 *  - `PLAYWRIGHT_MODULE=<playwright 模块目录> node render-c8-6-impl.mjs`。
 * 亮 / 暗 / 390px 各一张，文件名 `ux-c8-6-impl-<画面>-<light|dark|narrow>.png`。示例数据，不连宿主。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const out = (name) => new URL(name, import.meta.url).pathname;
const APP = 'http://127.0.0.1:5391/gallery/c8-states-impl.html';
const OWNER = 'http://127.0.0.1:5393/test/surface-preview/';
const VARIANTS = [
  ['light', false],
  ['dark', false],
  ['light', true],
];
const nameOf = (scheme, narrow) => (narrow ? 'narrow' : scheme);

/** [画面名, 地址, 等到哪个元素出现] */
const SHOTS = [
  ['s11b-runs', `${OWNER}?view=runs`, '[data-external-task]'],
  ['s11-turn-footer', `${OWNER}?view=turn`, '[data-turn-footer]'],
  ['s11-grant', `${OWNER}?view=grant`, '[data-external-grant]'],
  ['s12-identity', `${OWNER}?view=identity`, '[data-external-identity]'],
  ['s12-directory', `${OWNER}?view=directory`, '[data-external-directory]'],
  ['s15-runtimes', `${OWNER}?view=center`, '[data-external-runtimes-page]'],
  ['details-panel', `${OWNER}?view=details`, '.ant-tabs'],
  ['s13a', `${APP}?frame=holder-blocked`, '[data-holder-notice]'],
  ['s13b', `${APP}?frame=holder-absent`, '[data-holder-notice]'],
  ['s13c-starting', `${APP}?frame=holder-starting`, '[data-holder-notice]'],
  ['s13c-failed', `${APP}?frame=holder-failed`, '[data-holder-notice]'],
  ['s14-queue', `${APP}?frame=queue-restoring`, '[data-queue-restoring]'],
  ['s17-mention', `${APP}?frame=mention-dormant`, '[data-dormant-mention]'],
];

const browser = await chromium.launch();
try {
  for (const [name, url, ready] of SHOTS) {
    for (const [scheme, narrow] of VARIANTS) {
      const page = await browser.newPage({
        viewport: narrow ? { width: 390, height: 900 } : { width: 1240, height: 900 },
        deviceScaleFactor: narrow ? 2 : 1,
      });
      await page.goto(`${url}&scheme=${scheme}${narrow ? '&narrow=1' : ''}`, {
        waitUntil: 'networkidle',
      });
      await page.waitForSelector(ready, { timeout: 30000 });
      await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
      await page.waitForTimeout(500);
      await page.screenshot({
        path: out(`ux-c8-6-impl-${name}-${nameOf(scheme, narrow)}.png`),
        fullPage: true,
      });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
