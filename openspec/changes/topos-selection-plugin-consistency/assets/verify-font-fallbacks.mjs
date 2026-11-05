/* global document, getComputedStyle */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
const base = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
const { chromium } = createRequire(`${base}/packages/topos-app/package.json`)('playwright');
const browser = await chromium.launch();
const records = [];
try {
  for (const name of ['memory', 'automation', 'trajectory']) {
    const page = await browser.newPage();
    const css = await readFile(
      `${base}/packages/topos-plugin-${name}/src/surface/standalone.css`,
      'utf8',
    );
    await page.setContent(`<style>${css}</style><p>独立字体验收</p>`);
    const computed = await page.evaluate(() => ({
      font: getComputedStyle(document.documentElement).fontFamily,
      size: getComputedStyle(document.documentElement).fontSize,
    }));
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--font', 'monospace');
      document.documentElement.style.setProperty('--type-size', '18px');
    });
    const configured = await page.evaluate(() => ({
      font: getComputedStyle(document.documentElement).fontFamily,
      size: getComputedStyle(document.documentElement).fontSize,
    }));
    records.push({ name, initial: computed, configured });
    await page.close();
  }
  process.stdout.write(`${JSON.stringify(records)}\n`);
  await writeFile(
    `${base}/openspec/changes/topos-selection-plugin-consistency/assets/font-fallbacks.json`,
    `${JSON.stringify(records, null, 2)}\n`,
  );
} finally {
  await browser.close();
}
