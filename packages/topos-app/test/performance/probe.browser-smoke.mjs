import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { installProbe } from './probe.mjs';
import { createDriver } from './page-driver.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright');

test(
  '真实 Chromium 文档创建前注入、稳定采样与提示条关闭（不监听端口）',
  { timeout: 30000 },
  async () => {
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
      const errors = [];
      await context.addInitScript({
        content: `(${installProbe.toString()})(); window.__r27g.start();`,
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.stack));
      await page.route('http://127.0.0.1/r27g-smoke', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: `
      <html><head><style>main{width:800px;height:500px}button{width:100px;height:40px}.runtimeNotice{position:fixed;inset:0;z-index:1002;background:white}</style></head>
      <body><main>内容<button aria-label="设置" onclick="window.calls=(window.calls||0)+1">设置</button></main>
      <div class="runtimeNotice" role="status">背景错误<button onclick="this.parentElement.remove()">关闭</button></div></body></html>`,
        }),
      );
      await page.goto('http://127.0.0.1/r27g-smoke');
      await page.evaluate(() => window.__r27g.ready());
      await page.waitForFunction(() => window.__r27g.status().stable !== null);
      const interventions = [];
      const driver = createDriver(page, {
        timeout: 5000,
        onIntervention: (row) => interventions.push(row),
      });
      await driver.act({ role: 'button', name: '设置' });
      assert.equal(await page.evaluate(() => window.calls), 1);
      assert.equal(interventions.length, 1);
      const trace = await page.evaluate(() => window.__r27g.stop());
      assert.ok(trace.frames.length > 0);
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await browser.close();
    }
  },
);
