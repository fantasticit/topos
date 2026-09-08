/* global document, innerWidth */
import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const assets = path.dirname(fileURLToPath(import.meta.url));
const packages = path.resolve(assets, '../../../../node_modules/.pnpm');
const runtime = (await readdir(packages)).find((name) => /^playwright@/u.test(name));
const { chromium } = await import(
  pathToFileURL(path.join(packages, runtime, 'node_modules/playwright/index.mjs')).href
);
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const evidence = [];
try {
  for (const [view, scheme, width] of [
    ['config', 'light', 1200],
    ['config', 'dark', 600],
    ['status', 'light', 1200],
    ['status', 'dark', 600],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 960 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(
      `http://127.0.0.1:5173/gallery/external-agent-preview.html?view=${view}&scheme=${scheme}`,
    );
    await page
      .locator(view === 'config' ? 'input[aria-label="Codex 模型"]' : '[data-external-task]')
      .waitFor();
    if (view === 'status') {
      await page.locator('[data-mention-kind="agent"]').waitFor();
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    const row = view === 'status' ? await page.locator('[data-external-task]').boundingBox() : null;
    const composer = view === 'status' ? await page.locator('[data-composer]').boundingBox() : null;
    await page.screenshot({
      path: path.join(assets, `implemented-feedback-${view}-${scheme}-${width}-v5.png`),
      fullPage: true,
    });
    evidence.push({
      view,
      scheme,
      width,
      overflow,
      errors,
      aligned: !row || !composer || Math.abs(row.x - composer.x) < 2,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
await writeFile(
  path.join(assets, 'feedback-ui-verification-v5.json'),
  JSON.stringify(evidence, null, 2),
);
process.stdout.write(`${JSON.stringify(evidence)}\n`);
if (evidence.some((item) => item.overflow || item.errors.length || !item.aligned)) {
  process.exitCode = 1;
}
