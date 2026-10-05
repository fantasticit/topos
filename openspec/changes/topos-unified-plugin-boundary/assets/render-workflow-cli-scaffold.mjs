import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);

const source = new URL('workflow-cli-scaffold-v1.html', import.meta.url);
const captures = [
  {
    file: 'ux-workflow-cli-scaffold-v1-light.png',
    query: '?scheme=light',
    viewport: { width: 1440, height: 900 },
  },
  {
    file: 'ux-workflow-cli-scaffold-v1-dark.png',
    query: '?scheme=dark',
    viewport: { width: 1440, height: 900 },
  },
  {
    file: 'ux-workflow-cli-scaffold-v1-narrow.png',
    query: '?scheme=light&narrow=true',
    viewport: { width: 390, height: 844 },
  },
];

const browser = await chromium.launch({ headless: true });
try {
  for (const capture of captures) {
    const page = await browser.newPage({ viewport: capture.viewport, deviceScaleFactor: 1 });
    await page.goto(`${source.href}${capture.query}`);
    const report = await page.evaluate(async () => {
      await globalThis.document.fonts.ready;
      const first =
        globalThis.document.querySelector('[data-terminal-output="first"]')?.textContent ?? '';
      const repeat =
        globalThis.document.querySelector('[data-terminal-output="repeat"]')?.textContent ?? '';
      return {
        width: globalThis.innerWidth,
        height: globalThis.innerHeight,
        horizontalOverflow: globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
        verticalOverflow: globalThis.document.documentElement.scrollHeight > globalThis.innerHeight,
        firstHasExperts:
          first.includes('experts/reviewer.json') && first.includes('experts/builder.json'),
        firstHasTeam: first.includes('teams/demo/TEAM.md'),
        terminalMentionsUndiscoverableWorkflow:
          first.includes('workflows/look-first.md') || repeat.includes('workflows/look-first.md'),
        repeatHasSampleList: repeat.includes('铺下样例：'),
      };
    });
    if (
      report.horizontalOverflow ||
      report.verticalOverflow ||
      !report.firstHasExperts ||
      !report.firstHasTeam ||
      report.terminalMentionsUndiscoverableWorkflow ||
      report.repeatHasSampleList
    ) {
      throw new Error(`${capture.file}: UX 初稿校验失败：${JSON.stringify(report)}`);
    }
    await page.screenshot({
      path: fileURLToPath(new URL(capture.file, import.meta.url)),
      animations: 'disabled',
    });
    process.stdout.write(`${capture.file}: ${JSON.stringify(report)}\n`);
    await page.close();
  }
} finally {
  await browser.close();
}
