import assert from 'node:assert/strict';

import { JSDOM } from '../packages/topos-plugin-artifact/node_modules/jsdom/lib/api.js';
import { chromium } from '../packages/topos-plugin-artifact/node_modules/playwright/index.mjs';
import { sandboxPageOf } from '../packages/topos-plugin-artifact/dist/surface/collaboration/sandbox-page.js';

globalThis.DOMParser = new JSDOM('').window.DOMParser;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.on('console', (message) => process.stderr.write(`浏览器控制台：${message.text()}\n`));
  page.on('pageerror', (error) => process.stderr.write(`浏览器脚本错误：${error.message}\n`));
  await page.setContent(
    '<!doctype html><html><body><iframe sandbox="allow-scripts"></iframe></body></html>',
  );
  const html = sandboxPageOf(
    `
    <link rel="stylesheet" href="style.css">
    <main>页面</main>
    <script src="app.js"></script>
  `,
    'smoke-nonce',
    'null',
    {
      'index.html': '<main>页面</main>',
      'style.css': 'body { --bundle-ready: yes; }',
      'app.js': `
      window.toposPage.database.query('table-1').then((rows) => {
        document.body.dataset.result = rows[0].id;
      });
      fetch('data:text/plain,blocked').then(
        () => { document.body.dataset.network = 'allowed'; },
        () => { document.body.dataset.network = 'blocked'; },
      );
      document.body.dataset.loaded = 'yes';
      `,
    },
  );
  await page.evaluate((source) => {
    const frame = globalThis.document.querySelector('iframe');
    globalThis.window.addEventListener('message', (event) => {
      if (event.source !== frame.contentWindow || event.origin !== 'null') {
        return;
      }
      const data = event.data;
      if (data.channel !== 'topos-page-database' || data.nonce !== 'smoke-nonce') {
        return;
      }
      frame.contentWindow.postMessage(
        {
          channel: data.channel,
          nonce: data.nonce,
          id: data.id,
          ok: true,
          result: [{ id: 'record-1' }],
        },
        '*',
      );
    });
    frame.srcdoc = source;
  }, html);
  await page.waitForFunction(() => {
    const frame = globalThis.document.querySelector('iframe');
    return frame?.contentDocument === null;
  });
  const frame = page.frameLocator('iframe');
  try {
    await frame
      .locator('body[data-result="record-1"]')
      .waitFor({ state: 'attached', timeout: 5000 });
  } catch (error) {
    process.stderr.write(`页面内容：${await frame.locator('body').innerHTML()}\n`);
    throw error;
  }
  const network = await frame.locator('body').getAttribute('data-network');
  assert.equal(network, 'blocked');
  assert.equal(await frame.locator('body').getAttribute('data-loaded'), 'yes');
  const bundleStyle = await frame
    .locator('body')
    .evaluate((body) =>
      globalThis.getComputedStyle(body).getPropertyValue('--bundle-ready').trim(),
    );
  assert.equal(bundleStyle, 'yes');
  process.stdout.write('HTML 沙箱 SDK 浏览器联调通过。\n');
} finally {
  await browser.close();
}
