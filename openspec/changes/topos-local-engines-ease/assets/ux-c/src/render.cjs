/* eslint-disable */
/*
 * 渲染切片 C 初稿：每屏 × {亮宽, 暗宽, 亮窄 720, 亮窄 720 去标注（核对真实宽度与省略）}。两屏都没有动效（额度条静态、恢复行无入场动画），
 * 因此不出减少动态效果版（见 README）。
 * 用本机 Chrome（playwright-core 驱动），串行截图，单浏览器进程。
 * 等待判据：document.fonts.ready 加两帧 requestAnimationFrame，不用固定 sleep。
 * 重渲：node render.cjs [屏,屏]
 */
const path = require('node:path');
const {
  chromium,
} = require('/Users/custw/Documents/code/topos/topos-worktrees/local-engines-c/node_modules/.pnpm/playwright-core@1.65.2/node_modules/playwright-core');

const SRC = __dirname;
const OUT = path.join(SRC, '..', 'png');
const SCREENS = (process.argv[2] ?? 'c3-states,c3-menu,c4-limit').split(',');
const VARIANTS = [
  { tag: 'light-wide', scheme: 'light', width: 1280 },
  { tag: 'dark-wide', scheme: 'dark', width: 1280 },
  { tag: 'light-narrow', scheme: 'light', width: 720 },
  { tag: 'light-narrow-clean', scheme: 'light', width: 720, clean: true },
];

(async () => {
  const browser = await chromium.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
  });
  const results = [];
  for (const screen of SCREENS) {
    for (const v of VARIANTS) {
      const page = await browser.newPage({
        viewport: { width: v.width, height: 900 },
        deviceScaleFactor: 2,
        colorScheme: v.scheme,
      });
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      const url = `file://${path.join(SRC, 'draft.html')}?screen=${screen}&scheme=${v.scheme}${v.width < 760 ? '&narrow=1' : ''}${v.clean ? '&clean=1' : ''}`;
      await page.goto(url);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      const bad = await page.evaluate(() => {
        const issues = [];
        const root = getComputedStyle(document.documentElement);
        for (const v of ['--card', '--surface-page', '--text-primary', '--brand', '--tone-amber']) {
          if (!root.getPropertyValue(v).trim()) issues.push(`token 未解析：${v}`);
        }
        if (document.documentElement.scrollWidth > window.innerWidth + 1)
          issues.push('页面横向溢出');
        for (const el of document.querySelectorAll(
          '.panel, h3, .row, .composer, .grant, .alert, .tools',
        )) {
          if (el.scrollWidth > el.clientWidth + 1)
            issues.push(`横向溢出：${el.className || el.tagName}`);
        }
        return issues;
      });
      const file = path.join(OUT, `c-${screen}-v1-${v.tag}.png`);
      await page.screenshot({ path: file, fullPage: true });
      results.push({ file: path.basename(file), issues: [...bad, ...errors] });
      await page.close();
    }
  }
  await browser.close();
  console.log(
    JSON.stringify(
      results.filter((r) => r.issues.length),
      null,
      1,
    ),
  );
  console.log(`rendered ${results.length}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
