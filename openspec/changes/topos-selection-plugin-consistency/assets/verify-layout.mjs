/* global document */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
const base = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\/$/, '');
const require = createRequire(`${base}/packages/topos-app/package.json`);
const { chromium } = require('playwright');
const { createServer } = await import(
  `${base}/packages/topos-app/node_modules/vite/dist/node/index.js`
);
const server = await createServer({
  root: base,
  configFile: false,
  optimizeDeps: {
    entries: ['openspec/changes/topos-selection-plugin-consistency/assets/layout-preview.html'],
  },
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      'react-dom': `${base}/packages/topos-app/node_modules/react-dom`,
      react: `${base}/packages/topos-app/node_modules/react`,
    },
  },
  server: { host: '127.0.0.1', port: 0 },
});
await server.listen();
const browser = await chromium.launch();
const records = [];
try {
  for (const touch of [false, true]) {
    const page = await browser.newPage({ hasTouch: touch, viewport: { width: 1100, height: 900 } });
    await page.goto(
      `${server.resolvedUrls.local[0]}openspec/changes/topos-selection-plugin-consistency/assets/layout-preview.html`,
    );
    await page.getByRole('button', { name: '新建事项', exact: true }).waitFor();
    const result = await page.evaluate(() =>
      [...document.querySelectorAll('button,.ant-select')]
        .filter(
          (e) =>
            e.textContent?.includes('新建事项') ||
            e.getAttribute('aria-label') === '上一月' ||
            e.textContent?.includes('回到今天') ||
            e.textContent?.includes('提醒说明') ||
            e.classList.contains('ant-select'),
        )
        .map((e) => ({
          role: e.tagName,
          control: e.textContent || e.getAttribute('aria-label'),
          height: e.getBoundingClientRect().height,
          width: e.getBoundingClientRect().width,
        })),
    );
    if (result.length !== 5) {
      throw Error(`应当找到五个验收控件，实际为 ${result.length}`);
    }
    records.push({ touch, result });
    for (const control of result) {
      if (Math.min(control.height, control.width) < (touch ? 44 : 32)) {
        throw Error(JSON.stringify({ touch, control }));
      }
    }
    await page.close();
  }
  await writeFile(
    `${base}/openspec/changes/topos-selection-plugin-consistency/assets/control-hit-areas.json`,
    `${JSON.stringify(records, null, 2)}\n`,
  );
  process.stdout.write(`${JSON.stringify(records)}\n`);
} finally {
  await browser.close();
  await server.close();
}
