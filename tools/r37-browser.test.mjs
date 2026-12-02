/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { r34ViteConfig, listenR34Server } from './r34-browser-support.mjs';

const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const playwright = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const engines = process.env.R37_BROWSER ? [process.env.R37_BROWSER] : ['chromium', 'webkit'];
let server;
let base;
before(async () => {
  server = await createServer({
    ...(await r34ViteConfig()),
    cacheDir: '/private/tmp/topos-r37-vite-cache',
    optimizeDeps: { entries: ['packages/topos-app/test/r37.html'] },
  });
  base = await listenR34Server(server);
});
after(async () => {
  await server?.close();
});

// 每帧持续记录；完成展开且几何连续稳定后结束，帧数上限只用于报告不收敛。
function recordExpansion(selector) {
  const pane = document.querySelector('[data-scroll-pane]');
  const header = document.querySelector(selector);
  const group = header.closest('[data-turn-process-group]');
  const samples = [];
  const initial = header.getBoundingClientRect().top;
  let removed = false;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (node === group || node.contains?.(group)) {
          removed = true;
        }
      }
    }
  });
  observer.observe(pane, { childList: true, subtree: true });
  window.r37Recording = new Promise((resolve, reject) => {
    let stable = 0;
    function frame() {
      const sample = {
        top: header.getBoundingClientRect().top,
        scrollTop: pane.scrollTop,
        height: pane.scrollHeight,
        sameGroup: group === document.querySelector('[data-turn-process-group]'),
        connected: group.isConnected && header.isConnected,
        removed,
      };
      samples.push(sample);
      const previous = samples.at(-2);
      stable =
        header.getAttribute('aria-expanded') === 'true' &&
        previous &&
        sample.height === previous.height &&
        sample.scrollTop === previous.scrollTop
          ? stable + 1
          : 0;
      if (stable >= 12) {
        observer.disconnect();
        resolve({ initial, samples });
      } else if (samples.length >= 240) {
        observer.disconnect();
        reject(new Error(JSON.stringify(samples)));
      } else {
        requestAnimationFrame(frame);
      }
    }
    // 点击前也采一帧，避免只检查最终位置。
    frame();
  });
}
for (const engine of engines) {
  for (const scheme of ['light', 'dark']) {
    for (const width of [430, 1100]) {
      for (const reducedMotion of ['reduce', 'no-preference']) {
        for (const target of ['summary', 'thinking', 'tool']) {
          test(`${engine}/${scheme}/${width}/${reducedMotion}/${target} 保持阅读锚点与 DOM`, async () => {
            const browser = await playwright[engine].launch();
            const page = await browser.newPage({ viewport: { width, height: 740 }, reducedMotion });
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            try {
              await page.goto(`${base}packages/topos-app/test/r37.html?scheme=${scheme}`);
              const summary = '[data-turn-process-summary]';
              await page.locator(summary).waitFor();
              if (target !== 'summary') {
                await page.locator(summary).click();
              }
              const selector =
                target === 'summary'
                  ? summary
                  : `[data-turn-process-content] [data-process-toggle]`;
              const index = target === 'tool' ? 1 : 0;
              // 每个场景独立从贴底开始；不允许 Playwright 的自动滚入污染采样。
              await page.locator('[data-scroll-pane]').evaluate(async (pane) => {
                let previous = -1;
                let stable = 0;
                for (let i = 0; i < 120 && stable < 6; i++) {
                  pane.scrollTop = pane.scrollHeight;
                  await new Promise(requestAnimationFrame);
                  stable = previous === pane.scrollHeight ? stable + 1 : 0;
                  previous = pane.scrollHeight;
                }
              });
              const header = page.locator(selector).nth(index);
              await header.evaluate((node) => node.setAttribute('data-r37-target', 'true'));
              assert.equal(await header.getAttribute('aria-expanded'), 'false');
              const box = await header.boundingBox();
              assert.ok(box && box.y >= 0 && box.y + box.height <= 740, JSON.stringify(box));
              const bottom = await page
                .locator('[data-scroll-pane]')
                .evaluate((pane) => pane.scrollHeight - pane.scrollTop - pane.clientHeight);
              assert.ok(Math.abs(bottom) <= 1, `初始必须贴底：${bottom}`);
              await page.evaluate(recordExpansion, '[data-r37-target]');
              if (target === 'summary') {
                await header.focus();
                await page.keyboard.press('Enter');
              } else {
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
              }
              const result = await page.evaluate(() => window.r37Recording);
              console.log(
                JSON.stringify({ engine, scheme, width, reducedMotion, target, ...result }),
              );
              assert.ok(
                result.samples.at(-1).height > result.samples[0].height,
                '展开必须增加历史高度',
              );
              assert.ok(
                result.samples.every((sample) => Math.abs(sample.top - result.initial) <= 1),
                '折叠头逐帧位置偏移超过 1px',
              );
              assert.ok(
                result.samples.every(
                  (sample) => sample.connected && sample.sameGroup && !sample.removed,
                ),
                '处理记录被卸载或重挂',
              );
              assert.deepEqual(errors, []);
            } finally {
              await browser.close();
            }
          });
        }
      }
    }
  }
}
