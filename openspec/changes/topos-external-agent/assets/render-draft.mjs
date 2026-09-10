import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const assets = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(assets, '../../../..');
const packages = path.join(root, 'node_modules/.pnpm');
const runtime = (await readdir(packages)).find((name) => /^playwright@/u.test(name));
if (!runtime) {
  throw new Error('请先安装工作区依赖。');
}
const { chromium } = await import(
  pathToFileURL(path.join(packages, runtime, 'node_modules/playwright/index.mjs')).href
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 860 },
    deviceScaleFactor: 1,
  });
  for (const screen of ['config', 'engine', 'authorization', 'execution', 'diff']) {
    await page.goto(`${pathToFileURL(path.join(assets, 'ux-draft.html')).href}?screen=${screen}`);
    await page.screenshot({ path: path.join(assets, `s-${screen}-v3.png`), fullPage: true });
  }
  await page.goto(
    `${pathToFileURL(path.join(assets, 'ux-draft.html')).href}?screen=config&theme=dark`,
  );
  await page.screenshot({ path: path.join(assets, 's-config-dark-v3.png'), fullPage: true });
  await page.setViewportSize({ width: 600, height: 900 });
  await page.goto(`${pathToFileURL(path.join(assets, 'ux-draft.html')).href}?screen=execution`);
  await page.screenshot({ path: path.join(assets, 's-execution-narrow-v3.png'), fullPage: true });
} finally {
  await browser.close();
}
