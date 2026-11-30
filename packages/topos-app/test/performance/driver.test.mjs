import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { blockingRuntimeNotice, invokeFrames } from './page-driver.mjs';
import { documentEvidence } from './failure-evidence.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { JSDOM } = require('jsdom');

test('提示条真实命中设置按钮时保留产品遮挡证据，不使用强制点击', () => {
  const dom = new JSDOM(
    '<button aria-label="设置"></button><div role="status" class="_runtimeNotice_hash">通知<button>关闭</button></div>',
    { runScripts: 'outside-only' },
  );
  try {
    const { window } = dom;
    const notice = window.document.querySelector('[role=status]');
    window.Element.prototype.getBoundingClientRect = () => ({
      x: 24,
      y: 900,
      width: 1200,
      height: 50,
    });
    window.document.elementFromPoint = () => notice;
    const probe = window.eval(`(${blockingRuntimeNotice.toString()})`);
    const evidence = probe(window.document.querySelector('[aria-label]'));
    assert.ok(evidence.at > 0);
    assert.ok(evidence.box[2] > 1000);
    assert.equal(probe(notice.querySelector('button')), null);
  } finally {
    dom.window.close();
  }
});
test('缺失选中模式时记录实际 surface 失败态，而不是只留空结果', () => {
  const dom = new JSDOM(
    '<section data-plugin-settings-failed><p role="alert">加载失败</p></section>',
    { runScripts: 'outside-only' },
  );
  try {
    const result = dom.window.eval(`(${documentEvidence.toString()})`)();
    assert.equal(result.schemes.length, 0);
    assert.equal(result.surfaces[0].failed, true);
    assert.equal(result.alerts.length, 1);
  } finally {
    dom.window.close();
  }
});
test('可见辅助 about:blank iframe 不阻断主页面稳定，真正的插件 iframe 仍须观测', async () => {
  const main = {
    url: () => 'http://127.0.0.1/',
    evaluate: async () => ({ stable: 1, meaningful: 1 }),
  };
  const auxiliary = {
    url: () => 'about:blank',
    frameElement: async () => ({ isVisible: async () => true, getAttribute: async () => null }),
  };
  const surface = {
    url: () => 'about:blank',
    frameElement: async () => ({
      isVisible: async () => true,
      getAttribute: async () => 'surface',
    }),
    evaluate: async () => null,
  };
  const rows = await invokeFrames(
    { mainFrame: () => main, frames: () => [main, auxiliary, surface] },
    'status',
  );
  assert.equal(rows[1].reason, 'auxiliary-frame');
  assert.equal(rows[2].trace, null);
  assert.equal(rows[2].hidden, undefined);
});
