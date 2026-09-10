import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const assets = path.dirname(fileURLToPath(import.meta.url));
const packages = path.resolve(assets, '../../../../node_modules/.pnpm');
const runtime = (await readdir(packages)).find((name) => /^playwright@/u.test(name));
if (!runtime) {
  throw new Error('请先安装工作区依赖。');
}
const { chromium } = await import(
  pathToFileURL(path.join(packages, runtime, 'node_modules/playwright/index.mjs')).href
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 875 } });
  const url = pathToFileURL(path.join(assets, 'ux-mentions-v4.html')).href;
  for (const scene of ['menu', 'selected', 'authorization', 'reply', 'switch', 'queue']) {
    await page.goto(`${url}?scene=${scene}`);
    await page.screenshot({ path: path.join(assets, `m-${scene}-v4.png`), fullPage: true });
  }
  for (const status of ['loading', 'error']) {
    await page.goto(`${url}?scene=menu&status=${status}`);
    await page.screenshot({ path: path.join(assets, `m-menu-${status}-v4.png`), fullPage: true });
  }
  await page.goto(`${url}?scene=menu&theme=dark`);
  await page.screenshot({ path: path.join(assets, 'm-menu-dark-v4.png'), fullPage: true });
  await page.setViewportSize({ width: 480, height: 950 });
  await page.goto(`${url}?scene=reply&theme=dark`);
  await page.screenshot({ path: path.join(assets, 'm-reply-narrow-v4.png'), fullPage: true });
} finally {
  await browser.close();
}
