import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { listenR34Server, r34ViteConfig, readR34Geometry } from './r34-browser-support.mjs';

const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
const { JSDOM } = require('jsdom');

test('显式二级面板测量排除一级与其他祖先，并拒绝结构错位', () => {
  const dom = new JSDOM(`<main>
    <div data-plus-menu></div>
    <section data-plus-summon-panel>
      <nav data-plus-summon-groups></nav>
      <div data-summon-menu>
        <span class="ant-input-affix-wrapper"><input data-summon-search /></span>
        <div><button data-summon-id="one"></button></div>
      </div>
    </section>
  </main>`);
  try {
    const panel = dom.window.document.querySelector('[data-plus-summon-panel]');
    const primary = dom.window.document.querySelector('[data-plus-menu]');
    panel.getBoundingClientRect = () => ({ left: 12, right: 308, top: 200, bottom: 420 });
    primary.getBoundingClientRect = () => ({ left: 12, right: 212, top: 570, bottom: 632 });
    assert.deepEqual(readR34Geometry(panel).panel, {
      left: 12,
      right: 308,
      top: 200,
      bottom: 420,
    });
    assert.throws(() => readR34Geometry(primary));
    assert.throws(() => readR34Geometry(panel.parentElement));
    panel.querySelector('[data-summon-menu]').remove();
    assert.throws(() => readR34Geometry(panel));
  } finally {
    dom.window.close();
  }
});

test('Vite 依赖扫描仅以本例 HTML 为入口', async () => {
  const config = await r34ViteConfig();
  assert.deepEqual(config.optimizeDeps.entries, ['tools/r34-surface.html']);
});

test('启动直接向 HTTP 服务申请动态端口，不走 Vite 默认端口', async () => {
  const http = new EventEmitter();
  const calls = [];
  http.listen = (port, host, ready) => {
    calls.push({ port, host });
    ready();
  };
  http.address = () => ({ address: '127.0.0.1', port: 45678 });
  assert.equal(await listenR34Server({ httpServer: http }), 'http://127.0.0.1:45678/');
  assert.deepEqual(calls, [{ port: 0, host: '127.0.0.1' }]);
  assert.equal(http.listenerCount('error'), 0);
});
