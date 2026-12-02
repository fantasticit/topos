import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { prepareAppearance } from './appearance.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { JSDOM } = require('jsdom');

function fixture() {
  const dom = new JSDOM(
    `<div role="group" aria-label="显示模式">
    <button data-scheme-option="light" aria-pressed="false"></button>
    <button data-scheme-option="dark" aria-pressed="true"></button></div>
    <div><button data-media-choice aria-pressed="true"></button><button data-media-choice aria-pressed="false"></button></div>`,
    { runScripts: 'outside-only' },
  );
  const { document } = dom.window;
  const commands = [];
  function click(node) {
    for (const sibling of node.parentElement.querySelectorAll('button')) {
      sibling.setAttribute('aria-pressed', String(sibling === node));
    }
    if (node.dataset.schemeOption) {
      document.documentElement.dataset.scheme = node.dataset.schemeOption;
      commands.push({ mode: node.dataset.schemeOption });
    } else {
      const index = [...node.parentElement.children].indexOf(node);
      commands.push({ mediaIndex: index });
      document.querySelector('[data-background-preview-layer]')?.remove();
      if (index) {
        const layer = document.createElement('div');
        layer.dataset.backgroundPreviewLayer = '';
        document.body.append(layer);
      }
    }
  }
  const wrap = (node) => ({
    getAttribute: async (name) => node.getAttribute(name),
    evaluate: async (fn) => fn(node),
    click: async () => click(node),
    locator: (selector) =>
      selector === '..'
        ? wrap(node.parentElement)
        : {
            count: async () => node.querySelectorAll(selector).length,
            nth: (index) => wrap(node.querySelectorAll(selector)[index]),
          },
  });
  const locate = async ({ css }) => {
    const node = document.querySelector(css);
    if (!node) {
      throw new Error('模式或媒体未就绪');
    }
    return wrap(node);
  };
  const act = async (action) => {
    if (action.css) {
      await (await locate(action)).click();
    }
  };
  const page = {
    keyboard: { press: async () => {} },
    waitForFunction: async (fn, arg) => {
      if (!dom.window.eval(`(${fn.toString()})`)(arg)) {
        throw new Error('条件尚未生效');
      }
    },
  };
  return { page, act, locate, commands, close: () => dom.window.close() };
}
test('用公开选中语义读取原条件，成功后恢复模式与壁纸，不依赖 data-active', async () => {
  const view = fixture();
  try {
    const restore = await prepareAppearance(view.page, 'light', 'on', view.act, view.locate);
    await restore();
    assert.deepEqual(view.commands, [
      { mode: 'light' },
      { mediaIndex: 1 },
      { mode: 'dark' },
      { mediaIndex: 0 },
    ]);
  } finally {
    view.close();
  }
});
test('外观生效失败与恢复失败同时发生时保留原始 fatal', async () => {
  const view = fixture();
  try {
    view.page.waitForFunction = async () => {
      throw new Error('原始失败');
    };
    const act = async (action) => {
      if (action.css?.includes('"dark"')) {
        throw new Error('恢复失败');
      }
      return view.act(action);
    };
    await assert.rejects(
      prepareAppearance(view.page, 'light', 'on', act, view.locate),
      (error) => error.message === '原始失败' && error.cleanupError === '恢复失败',
    );
  } finally {
    view.close();
  }
});
