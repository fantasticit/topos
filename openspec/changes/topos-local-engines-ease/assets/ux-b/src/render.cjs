/* eslint-disable */
/*
 * 渲染切片 B 初稿：每屏 × {亮宽, 暗宽, 亮窄, 亮宽减少动态效果}。
 * 用本机 Chrome（playwright-core 驱动），串行截图，单浏览器进程，避免高负载下并发。
 * 等待判据：document.fonts.ready 加两帧 requestAnimationFrame，不用固定 sleep。
 */
const path = require('node:path');
const {
  chromium,
} = require('/Users/custw/Documents/code/topos/topos-worktrees/local-engines-ease/node_modules/.pnpm/playwright-core@1.62.1/node_modules/playwright-core');

const SRC = __dirname;
const OUT = path.join(SRC, '..', 'png');
const SCREENS = (
  process.argv[2] ??
  's1-first,s1-mixed,s1-ready,s1-deeplink,s1-states,s2-revoke,s3-login,s4-grant,s5-recovery,s6-onboarding,s7-directory,motion,flow'
).split(',');
const VARIANTS = [
  { tag: 'light-wide', scheme: 'light', width: 1280, reduce: false },
  { tag: 'dark-wide', scheme: 'dark', width: 1280, reduce: false },
  { tag: 'light-narrow', scheme: 'light', width: 720, reduce: false },
  { tag: 'light-wide-reduce', scheme: 'light', width: 1280, reduce: true },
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
        reducedMotion: v.reduce ? 'reduce' : 'no-preference',
      });
      const url = `file://${path.join(SRC, 'draft.html')}?screen=${screen}&scheme=${v.scheme}${v.width < 760 ? '&narrow=1' : ''}${v.reduce ? '&motion=reduce' : ''}`;
      await page.goto(url);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      });
      const bad = await page.evaluate(() => {
        const issues = [];
        const root = getComputedStyle(document.documentElement);
        if (!root.getPropertyValue('--card').trim()) issues.push('tokens.css 未加载');
        for (const el of document.querySelectorAll('.row, .composer, .modal, .card')) {
          if (el.scrollWidth > el.clientWidth + 1) issues.push(`横向溢出：${el.className}`);
        }
        return issues;
      });
      const file = path.join(OUT, `b-${screen}-v1-${v.tag}.png`);
      await page.screenshot({ path: file, fullPage: true });
      results.push({ file: path.basename(file), issues: bad });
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
