import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(
  new URL('../../../../packages/topos-app/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const results = [];
const prefix = process.argv[2] === 'integration' ? 'integration' : 'implementation';
for (const [name, view, scheme, width, offline] of [
  ['participants-light', '', 'light', 1200, false],
  ['participants-dark', '', 'dark', 1200, false],
  ['participants-narrow', '', 'light', 390, true],
  ['context-light', 'context', 'light', 1200, false],
  ['workspace-dark', 'workspace', 'dark', 1200, false],
  ['workspace-narrow', 'workspace', 'light', 390, false],
  ['settings-light', 'settings', 'light', 1200, false],
]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(
    `http://127.0.0.1:5198/gallery/external-monitor-preview.html?view=${view}&scheme=${scheme}&offline=${offline}`,
  );
  await page.getByRole('button').first().waitFor();
  await page.evaluate(() => globalThis.document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(new URL(`${prefix}-${name}.png`, import.meta.url)),
    fullPage: true,
    animations: 'disabled',
  });
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  await page.keyboard.press('Tab');
  const keyboardFocus = await page.evaluate(() => globalThis.document.activeElement?.tagName);
  results.push({ name, errors, overflow, keyboardFocus });
  await page.close();
}
await browser.close();
process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
if (results.some((result) => result.errors.length || result.overflow)) {
  process.exitCode = 1;
}
