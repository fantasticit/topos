import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const assets = path.dirname(fileURLToPath(import.meta.url));
const packages = path.resolve(assets, '../../../../node_modules/.pnpm');
const runtime = (await readdir(packages)).find((name) => /^playwright@/u.test(name));
const { chromium } = await import(
  pathToFileURL(path.join(packages, runtime, 'node_modules/playwright/index.mjs')).href
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const [screen, theme, width] of [
    ['error', 'light', 1200],
    ['running', 'dark', 1200],
    ['config', 'light', 1200],
    ['config', 'dark', 600],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 960 } });
    await page.goto(
      `${pathToFileURL(path.join(assets, 'ux-feedback-v5.html')).href}?screen=${screen}&theme=${theme}`,
    );
    await page.screenshot({
      path: path.join(assets, `feedback-${screen}-${theme}-${width}-v5.png`),
      fullPage: true,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
