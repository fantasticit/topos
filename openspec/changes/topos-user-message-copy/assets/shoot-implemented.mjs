import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
const base = process.env.GALLERY_URL;
if (playwrightModule === undefined || base === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 与 GALLERY_URL 指定 Playwright 模块目录与画廊地址。');
}
const { chromium } = require(playwrightModule);
const browser = await chromium.launch({ headless: true });

for (const [scheme, width] of [
  ['light', 1200],
  ['dark', 1200],
  ['light', 430],
]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(`${base}/gallery.html`);
  const section = page.locator(`#${scheme}-user`);
  await section.waitFor();
  await section.screenshot({
    path: fileURLToPath(new URL(`implemented-${scheme}-${width}.png`, import.meta.url)),
  });
  await page.close();
}

/*
 * 已复制那一帧：真点一下，不摆拍。浏览器不给剪贴板权限时按钮就该停在默认态，
 * 那种情况下这张图会拍出"没有对勾"——那也是实情，不该靠 CSS 伪造一个绿对勾交差。
 */
const context = await browser.newContext({
  viewport: { width: 1200, height: 900 },
  deviceScaleFactor: 2,
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
await page.goto(`${base}/gallery.html`);
const section = page.locator('#light-user');
await section.waitFor();
await section.locator('[data-copy-user-message]').first().click();
await section.locator('[data-copy-user-message][data-copied="true"]').first().waitFor();
await section.screenshot({
  path: fileURLToPath(new URL('implemented-light-copied.png', import.meta.url)),
});

/*
 * **真剪贴板里到底是什么。** 截图只能证明按钮换了个图标；这一段读回系统剪贴板，
 * 拿到的必须是输入框文法而不是芯片上的显示名——那正是这次改动的全部主张。
 * 对不上就让脚本失败，别把一句没有证据的话留在 tasks.md 里。
 */
const second = section.locator('[data-copy-user-message]').nth(1);
await second.click();
await second.locator('xpath=self::*[@data-copied="true"]').waitFor();
const copied = await page.evaluate(
  // 这一句在浏览器里跑，`navigator` 是那边的全局。
  /* eslint-disable-next-line no-undef */
  () => navigator.clipboard.readText(),
);
const expected =
  '@file{art-1|review-transcript.md} 第三节那条裁决还成立吗？顺便听听 @expert{code-reviewer} 的意见。';
if (copied !== expected) {
  throw new Error(`剪贴板里不是那一句：${copied}`);
}
process.stdout.write(`剪贴板：${copied}\n`);
await context.close();

await browser.close();
