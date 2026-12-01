/* eslint-env browser */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const require = createRequire(path.join(app, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
const { TEST_ALIAS } = await import(pathToFileURL(path.join(app, 'vitest.alias.ts')).href);
const playwright = require('playwright');
let server;
let browser;
const report = { engine: process.env.R35_BROWSER ?? 'chromium', runs: [] };

// 不声明修复通过；记录真实节点的布局、裁剪链、水平滚动与命中结果。
async function measure(page) {
  return page.locator('[data-session]').evaluateAll((rows) => {
    const rect = (node) => {
      const b = node.getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height, right: b.right, bottom: b.bottom };
    };
    const describe = (node) => {
      const css = getComputedStyle(node);
      const box = rect(node);
      const clientLeft = box.x + node.clientLeft;
      return {
        tag: node.tagName,
        classes: node.className,
        box,
        clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth,
        scrollLeft: node.scrollLeft,
        clientLeft,
        clientRight: clientLeft + node.clientWidth,
        overflowX: css.overflowX,
        overflowY: css.overflowY,
        scrollbarGutter: css.scrollbarGutter,
        width: css.width,
        minWidth: css.minWidth,
        maxWidth: css.maxWidth,
        flex: css.flex,
        boxSizing: css.boxSizing,
        padding: css.padding,
        border: css.borderWidth,
        transform: css.transform,
        position: css.position,
      };
    };
    return rows.slice(0, 8).map((row) => {
      const action = row.parentElement.querySelector('[data-archive-session]');
      const ancestors = [];
      for (let p = row.parentElement; p; p = p.parentElement) {
        ancestors.push(describe(p));
      }
      const actionBox = action ? rect(action) : null;
      const glyph = action?.querySelector('svg');
      const glyphBox = glyph ? rect(glyph) : null;
      const clips = ancestors.filter((a) =>
        ['hidden', 'clip', 'auto', 'scroll'].includes(a.overflowX),
      );
      const right = Math.min(...clips.map((a) => a.clientRight));
      const left = Math.max(...clips.map((a) => a.clientLeft));
      const hit = glyphBox
        ? document.elementFromPoint(glyphBox.right - 1, glyphBox.y + glyphBox.height / 2)
        : null;
      return {
        id: row.dataset.session,
        row: describe(row),
        label: describe(row.querySelector('[data-session-label]')),
        mentions: row.querySelectorAll('[data-mention-kind]').length,
        source: Boolean(row.querySelector('[data-session-source]')),
        action: actionBox,
        glyph: glyphBox,
        actionClipped:
          actionBox !== null && (actionBox.right > right + 0.5 || actionBox.x < left - 0.5),
        glyphClipped:
          glyphBox !== null && (glyphBox.right > right + 0.5 || glyphBox.x < left - 0.5),
        rightGlyphHit: Boolean(hit && action?.contains(hit)),
        ancestors,
      };
    });
  });
}
const settle = (page) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
try {
  const alias = { ...TEST_ALIAS };
  for (const name of ['react', 'react-dom', 'antd']) {
    alias[name] = path.dirname(require.resolve(`${name}/package.json`));
  }
  const iconRequire = createRequire(
    path.join(root, 'packages/topos-plugin-assistant-channels/package.json'),
  );
  alias['@phosphor-icons/react'] = path.dirname(
    iconRequire.resolve('@phosphor-icons/react/package.json'),
  );
  server = await createServer({
    root,
    configFile: false,
    cacheDir: '/tmp/topos-r35-vite-cache',
    plugins: [react()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  browser = await playwright[report.engine].launch();
  for (const scheme of ['light', 'dark']) {
    for (const width of [260, 220]) {
      const page = await browser.newPage({
        viewport: { width: 1100, height: 760 },
        reducedMotion: 'reduce',
      });
      const run = { scheme, width, errors: [], samples: [] };
      report.runs.push(run);
      page.on('pageerror', (error) => run.errors.push(error.message));
      try {
        const url =
          process.env.R35_URL ??
          `${server.resolvedUrls.local[0]}tools/r35-surface.html?scheme=${scheme}&width=${width}`;
        await page.goto(url);
        await page.locator('[data-session]').first().waitFor();
        await settle(page);
        run.samples.push({ phase: 'initial', rows: await measure(page) });
        for (const index of [0, 1, 2, 3]) {
          const row = page.locator('[data-session]').nth(index);
          await row.hover();
          await settle(page);
          run.samples.push({ phase: `hover-${index}`, rows: await measure(page) });
          await row.focus();
          await page.keyboard.press('Tab');
          await row.evaluate((node) => node.scrollIntoView({ block: 'nearest' }));
          await settle(page);
          run.samples.push({ phase: `focus-scroll-${index}`, rows: await measure(page) });
          await row.click();
          await settle(page);
          run.samples.push({ phase: `click-${index}`, rows: await measure(page) });
        }
        await page.locator('[data-session]').nth(1).hover();
        await page.mouse.wheel(160, 320);
        await settle(page);
        run.samples.push({ phase: 'wheel', rows: await measure(page) });
        await page.screenshot({ path: `/tmp/r35-${report.engine}-${scheme}-${width}.png` });
      } catch (error) {
        run.errors.push(error.message);
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser?.close();
  await server?.close();
  await writeFile(
    process.env.R35_OUTPUT ?? '/tmp/topos-r35-probe.json',
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      engine: report.engine,
      runs: report.runs.map((run) => ({
        scheme: run.scheme,
        width: run.width,
        errors: run.errors,
        samples: run.samples.length,
        clipped: run.samples.flatMap((s) =>
          s.rows.filter((r) => r.glyphClipped).map((r) => ({ phase: s.phase, id: r.id })),
        ),
      })),
    }),
  );
}
