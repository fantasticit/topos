/**
 * S-APP-30「移除桌面宠物」UX 初稿（局部图）的确定性渲染。
 *
 * 用法：`PLAYWRIGHT_MODULE=<playwright 模块目录> node render-remove-desktop-pet.mjs`。
 * 设计源是同目录的 `remove-desktop-pet-v1.html`（引用 App 的主题 token），按亮 / 暗 / 390px
 * 三种条件各截一张整页图；390px 下自检无横向溢出。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const source = new URL('remove-desktop-pet-v1.html', import.meta.url).href;
const out = (name) => new URL(name, import.meta.url).pathname;

const SHOTS = [
  {
    scheme: 'light',
    viewport: { width: 1280, height: 900 },
    name: 'ux-remove-desktop-pet-v1-light.png',
  },
  {
    scheme: 'dark',
    viewport: { width: 1280, height: 900 },
    name: 'ux-remove-desktop-pet-v1-dark.png',
  },
  {
    scheme: 'light',
    viewport: { width: 390, height: 900 },
    name: 'ux-remove-desktop-pet-v1-narrow-light.png',
  },
];

const browser = await chromium.launch();
try {
  for (const shot of SHOTS) {
    const page = await browser.newPage({ viewport: shot.viewport, deviceScaleFactor: 1 });
    await page.goto(`${source}?scheme=${shot.scheme}`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (overflow) {
      throw new Error(`${shot.name}：出现横向溢出`);
    }
    await page.screenshot({ path: out(shot.name), fullPage: true });
    await page.close();
  }
} finally {
  await browser.close();
}
