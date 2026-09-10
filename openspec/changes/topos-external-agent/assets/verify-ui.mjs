const print = (value) => process.stdout.write(`${value}\n`);
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const assets = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(assets, '../../../..');
const packages = path.join(root, 'node_modules/.pnpm');
const runtime = (await readdir(packages)).find((name) => /^playwright@/u.test(name));
const { chromium } = await import(
  pathToFileURL(path.join(packages, runtime, 'node_modules/playwright/index.mjs')).href
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 950 } });
  page.on('pageerror', (error) => errors.push(String(error)));
  for (const scheme of ['light', 'dark']) {
    for (const view of ['config', 'engine', 'authorization', 'details']) {
      await page.goto(
        `http://127.0.0.1:5198/gallery/external-agent-preview.html?view=${view}&scheme=${scheme}`,
      );
      if (view === 'config') {
        await page.getByLabel('Codex 程序路径').waitFor();
      } else if (view === 'engine') {
        await page.getByLabel('执行引擎').selectOption('codex');
        await page.getByLabel('项目目录').fill('D:/Projects/project');
        await page.getByLabel('任务内容').fill('完善参数检查并补充测试');
      } else if (view === 'details') {
        await page.getByRole('button', { name: '查看或刷新差异' }).click();
        await page.getByRole('checkbox').waitFor();
        await page.getByRole('button', { name: '提交并合入' }).scrollIntoViewIfNeeded();
      } else {
        await page.getByText('授权并执行', { exact: true }).waitFor();
      }
      await page.screenshot({
        path: path.join(assets, `implemented-${view}-${scheme}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
  }
  await page.setViewportSize({ width: 600, height: 950 });
  await page.goto(
    'http://127.0.0.1:5198/gallery/external-agent-preview.html?view=authorization&scheme=dark',
  );
  await page.getByText('授权并执行', { exact: true }).waitFor();
  await page.keyboard.press('Tab');
  await page.screenshot({
    path: path.join(assets, 'implemented-authorization-narrow.png'),
    fullPage: true,
    animations: 'disabled',
  });
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  await writeFile(
    path.join(assets, 'ui-verification.json'),
    JSON.stringify({ errors, narrowOverflow: overflow }, null, 2),
  );
  print(JSON.stringify({ errors, narrowOverflow: overflow }));
  if (errors.length || overflow) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
