import { createRequire } from 'node:module';
import { writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { r34ViteConfig, listenR34Server } from '../../../../tools/r34-browser-support.mjs';
import { screens, futureScreens, version } from './catalog.mjs';
import { writeCatalog } from './catalog-docs.mjs';
import { settleCapture, readCapture } from './capture-stability.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const require = createRequire(resolve(root, 'packages/topos-app/package.json'));
const vite = await import(pathToFileURL(require.resolve('vite')).href);
const entry = 'openspec/changes/meyli-session-engines/drafts/index.html';
const config = {
  ...(await r34ViteConfig()),
  cacheDir: await mkdtemp('/private/tmp/meyli-engine-drafts-'),
  optimizeDeps: { entries: [entry] },
};
if (process.argv.includes('--build-only')) {
  const result = await vite.build({
    ...config,
    logLevel: 'warn',
    build: { write: false, minify: false, rollupOptions: { input: resolve(root, entry) } },
  });
  process.stdout.write(
    `${JSON.stringify({ status: 'fixture-build-pass', outputs: (Array.isArray(result) ? result : [result]).reduce((sum, item) => sum + item.output.length, 0), limitation: '仅编译真实组件夹具，不证明浏览器视觉通过' })}\n`,
  );
} else {
  const { chromium } = await import(
    resolve(root, 'node_modules/.pnpm/playwright@1.62.1/node_modules/playwright/index.mjs')
  );
  const assets = resolve(here, '../assets');
  await mkdir(assets, { recursive: true });
  const selectedScreens = process.argv.includes('--include-p4')
    ? [...screens, ...futureScreens]
    : screens;
  const server = await vite.createServer(config);
  let browser;
  const images = [];
  const issues = [];
  try {
    const base = await listenR34Server(server);
    browser = await chromium.launch();
    for (const theme of ['light', 'dark']) {
      for (const [size, width, height] of [
        ['wide', 1280, 900],
        ['narrow', 430, 932],
      ]) {
        for (const motion of ['standard', 'reduce']) {
          const page = await browser.newPage({
            viewport: { width, height },
            colorScheme: theme,
            reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference',
            deviceScaleFactor: 1,
          });
          page.on('pageerror', (error) =>
            issues.push({ kind: 'pageerror', message: error.message }),
          );
          page.on('response', (response) => {
            if (response.status() >= 400 && !response.url().endsWith('/favicon.ico')) {
              issues.push({
                kind: 'resource',
                status: response.status(),
                url: new URL(response.url()).pathname,
              });
            }
          });
          for (const [id, title] of selectedScreens) {
            const url = new URL(entry, base);
            url.search = new URLSearchParams({
              screen: id,
              scheme: theme,
              narrow: width === 430 ? '1' : '0',
            }).toString();
            await page.goto(url.href, { timeout: 120000 });
            await page.waitForFunction(() => globalThis.draftReady === true, undefined, {
              timeout: 120000,
            });
            await page.evaluate(() => globalThis.document.fonts.ready);
            if (id === 's01-models') {
              await page.locator('[data-composer-model]').click();
              await page.locator('[data-model-option]').first().waitFor();
              await page.locator('[data-draft-change="M01"]').first().waitFor();
            }
            if (['s02-permissions', 's10-full-access'].includes(id)) {
              await page.locator('[data-permission-pick]').click();
              await page.locator('[data-draft-auto-slot]').waitFor();
              if (id === 's10-full-access') {
                await page.locator('[data-sandbox-option="danger-full-access"]').click();
                await page.locator('[data-sandbox-confirm]').waitFor();
              }
            }
            if (id === 's03-approval') {
              await page.locator('[data-permission-panel]').waitFor();
            }
            if (id === 's04-output') {
              await page.locator('[data-call-id="build-current"] [data-process-content]').waitFor();
              await page.evaluate(() => globalThis.appendDraftOutput());
              await page.waitForFunction(() =>
                globalThis.document
                  .querySelector('[data-call-id="build-current"]')
                  ?.textContent?.includes('src/view.ts'),
              );
            }
            if (id === 's05-quota') {
              await page.locator('[data-quota-trigger]').click();
              await page.locator('.draft-quota-detail').waitFor();
            }
            await settleCapture(page);
            const info = await readCapture(page);
            const quotaMissing =
              (id === 's05-quota' && !info.quotaDetail) ||
              (id === 's05-quota-collapsed' && !info.quotaSummary);
            if (
              info.overflow ||
              info.clipped ||
              info.translucent ||
              info.permissionOverlap ||
              info.permissionMisaligned ||
              quotaMissing ||
              !info.actualShell ||
              !info.actualTranscript ||
              (!info.actualComposer && id !== 's13-header-option')
            ) {
              issues.push({ kind: 'layout', id, theme, size, motion, quotaMissing, ...info });
            }
            const file = `${id}-${version}-${theme}-${size}-${motion}.png`;
            await page.screenshot({ path: resolve(assets, file) });
            images.push({ id, title, file, theme, size, motion, width, height, ...info });
          }
          await page.close();
        }
      }
    }
  } finally {
    await browser?.close();
    await server.close();
  }
  await writeFile(
    resolve(here, `captures-${version}.json`),
    `${JSON.stringify({ version, evidence: '真实组件设计夹具，非产品或原生桌面验收', images, issues }, null, 2)}\n`,
  );
  const counts = await writeCatalog(images);
  process.stdout.write(`${JSON.stringify({ ...counts, issues: issues.length })}\n`);
  if (issues.length) {
    process.exitCode = 1;
  }
}
