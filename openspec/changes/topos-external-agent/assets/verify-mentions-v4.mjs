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
const errors = [];
const evidence = [];
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 980 } });
  page.on('pageerror', (error) => errors.push(String(error)));
  const base = 'http://127.0.0.1:5198/gallery/external-mentions-preview.html';
  for (const scheme of ['light', 'dark']) {
    await page.goto(`${base}?scheme=${scheme}`);
    const input = page.locator('[data-composer-input]');
    await input.fill('@');
    await page.getByRole('option', { name: 'Codex', exact: true }).waitFor();
    await page.screenshot({
      path: path.join(assets, `implemented-mentions-menu-${scheme}-v4.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('option', { name: 'Codex', exact: true }).click();
    await input.pressSequentially('检查参数校验并补充测试');
    await page.screenshot({
      path: path.join(assets, `implemented-mentions-selected-${scheme}-v4.png`),
      fullPage: true,
      animations: 'disabled',
    });
    await page.locator('[data-composer-send="send"]').click();
    await input.pressSequentially(' @cl');
    await input.press('Enter');
    await page.locator('[data-composer-input] [data-mention-id="claude"]').waitFor();
    evidence.push({
      scheme,
      receiver: await page
        .locator('[data-composer-input] [data-mention-kind="agent"]')
        .getAttribute('data-mention-id'),
    });
    await page.goto(`${base}?scheme=${scheme}&scene=authorization`);
    await page.getByText('授权并执行', { exact: true }).waitFor();
    await page.screenshot({
      path: path.join(assets, `implemented-mentions-authorization-${scheme}-v4.png`),
      fullPage: true,
      animations: 'disabled',
    });
  }
  await page.setViewportSize({ width: 480, height: 950 });
  await page.goto(`${base}?scheme=dark`);
  const input = page.locator('[data-composer-input]');
  await input.fill('@cod');
  await page.getByRole('option', { name: 'Codex', exact: true }).click();
  await input.pressSequentially('继续检查异常输入');
  await page.screenshot({
    path: path.join(assets, 'implemented-mentions-narrow-v4.png'),
    fullPage: true,
    animations: 'disabled',
  });
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  await writeFile(
    path.join(assets, 'mentions-ui-verification.json'),
    JSON.stringify({ errors, evidence, narrowOverflow: overflow }, null, 2),
  );
  process.stdout.write(`${JSON.stringify({ errors, evidence, narrowOverflow: overflow })}\n`);
  if (errors.length || overflow) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
