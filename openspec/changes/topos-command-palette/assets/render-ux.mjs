/**
 * 静态设计稿导出。**不连接 Topos 宿主，不读取任何真实会话**——稿子里的任务标题、
 * 工作区名与文件名都是虚构的示例数据。
 *
 * 连接逻辑在 `cdp.mjs`，与实现验收截图（`capture-impl.mjs`）共用。
 *
 * 用法：node render-ux.mjs [只导出这一屏]
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { launchChrome, openPage } from './cdp.mjs';

const SCREENS = [
  'ux-01-default',
  'ux-02-search',
  'ux-03-commands',
  'ux-04-states',
  'ux-05-row-actions',
  'ux-06-dark',
  'ux-07-narrow',
  'ux-08-keyboard',
];

const only = process.argv[2];
const chrome = await launchChrome(9333);
try {
  for (const screen of SCREENS.filter((name) => !only || name === only)) {
    const page = await openPage(chrome.cdp, { width: 1440, height: 1000 });
    await page.goto(new URL(`${screen}.html`, import.meta.url).href);
    const report = await page.evaluate(`(async () => {
      await document.fonts.ready;
      const board = document.querySelector('.board').getBoundingClientRect();
      // 窄窗口那一屏里，真正要守的是 430 宽的窗口本身（.frame），不是画板。
      const frame = document.querySelector('.frame');
      const measured = frame ?? document.documentElement;
      const viewport = frame ? frame.clientWidth : innerWidth;
      return {
        box: { x: board.x + scrollX, y: board.y + scrollY, width: board.width, height: board.height },
        overflow: measured.scrollWidth > viewport,
        viewport,
        content: measured.scrollWidth,
      };
    })()`);
    if (report.overflow) {
      throw new Error(`${screen}: 横向溢出 ${JSON.stringify(report)}`);
    }
    const out = fileURLToPath(new URL(`${screen}.png`, import.meta.url));
    writeFileSync(out, await page.screenshot({ ...report.box, scale: 2 }));
    /*
     * 按 2 倍渲染再下采样回 CSS 尺寸：直接出 1 倍图，中文小字的笔画会掉一半；
     * 直接留 2 倍图，八张要占 6 MB，而这些图是要随仓走的。`sips` 是 macOS 自带的，
     * 与 `cdp.mjs` 里写死的 Chrome 路径同一个前提；没有它就留着 2 倍图，
     * 不让出图整个失败。
     */
    const shrunk = spawnSync('sips', ['--resampleWidth', String(report.box.width), out]);
    if (shrunk.status !== 0) {
      process.stdout.write(`${screen}: 未能下采样（缺少 sips），保留 2 倍图\n`);
    }
    process.stdout.write(`${screen}: ${JSON.stringify(report)}\n`);
    await page.close();
  }
} finally {
  await chrome.close();
}
