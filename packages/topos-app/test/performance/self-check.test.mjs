import process from 'node:process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { installProbe } from './probe.mjs';
import { summarize } from './report.mjs';
import { profilerBabelPlugin } from './profile-plugin.mjs';
import { instrumentHostSource } from './host-timing.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { JSDOM } = require('jsdom');
function clockedWindow(supported = ['layout-shift', 'longtask', 'event']) {
  const dom = new JSDOM('<main><article>内容</article></main>', {
    runScripts: 'outside-only',
    url: 'http://127.0.0.1/',
  });
  const win = dom.window;
  let now = 100;
  let id = 0;
  const queue = new Map();
  const observers = new Map();
  Object.defineProperty(win.performance, 'timeOrigin', { value: 0 });
  win.performance.now = () => now;
  win.performance.getEntriesByType = () => [];
  win.requestAnimationFrame = (fn) => {
    queue.set(++id, fn);
    return id;
  };
  win.cancelAnimationFrame = (key) => queue.delete(key);
  win.document.getAnimations = () => [];
  win.Element.prototype.getClientRects = function () {
    return this.style.display === 'none' ? [] : [{}];
  };
  win.Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, width: 500, height: 300 });
  win.PerformanceObserver = class {
    static supportedEntryTypes = supported;
    constructor(callback) {
      this.callback = callback;
    }
    observe({ type }) {
      observers.set(type, this.callback);
    }
  };
  win.eval(`(${installProbe.toString()})();`);
  return {
    win,
    close: () => dom.window.close(),
    tick(ms = 16) {
      now += ms;
      const batch = [...queue.values()];
      queue.clear();
      batch.forEach((fn) => fn(now));
    },
    emit(type, rows) {
      observers.get(type)?.({ getEntries: () => rows });
    },
  };
}

test('记录短加载、重挂、位移和阻塞，不把 hadRecentInput 位移计入标准 CLS', async () => {
  const fixture = clockedWindow();
  const { win, tick, emit } = fixture;
  try {
    const skeleton = win.document.createElement('div');
    skeleton.className = 'ant-skeleton';
    win.document.querySelector('main').append(skeleton);
    win.__r27g.start({ selector: 'main', containers: 'main,article', quietMs: 40 });
    win.__r27g.ready();
    tick(50);
    skeleton.remove();
    const original = win.document.querySelector('article');
    original.replaceWith(original.cloneNode(true));
    await Promise.resolve();
    emit('layout-shift', [
      { startTime: 155, value: 0.2, hadRecentInput: true },
      { startTime: 156, value: 0.1, hadRecentInput: false },
    ]);
    emit('longtask', [{ startTime: 151, duration: 80 }]);
    tick(30);
    tick(50);
    const result = win.__r27g.stop();
    assert.equal(result.loading[0].flash, true);
    assert.equal(result.cls, 0.1);
    assert.ok(Math.abs(result.allShiftSum - 0.3) < 1e-8);
    assert.equal(result.tbtApproxMs, 30);
    assert.ok(result.mutations.some((row) => row.removed.length && row.added.length));
    assert.ok(result.stableMs > 0);
  } finally {
    fixture.close();
  }
});
test('缺少 Chromium 指标时保持 null，不能生成全零通过报告', () => {
  const fixture = clockedWindow([]);
  try {
    fixture.win.__r27g.start();
    fixture.tick();
    const trace = fixture.win.__r27g.stop();
    assert.equal(trace.cls, null);
    assert.equal(trace.events, null);
    assert.equal(trace.tbtApproxMs, null);
    assert.equal(summarize([{ index: 0, trace }]).maxFrameShiftSum, null);
  } finally {
    fixture.close();
  }
});
test('RPC 判重保留 frame 边界及未结束请求，不把 RTT 冒充宿主执行时间', () => {
  const trace = (rpc) => ({
    rpc,
    allShiftSum: null,
    longtasks: null,
    resources: [],
    profiler: null,
  });
  const row = { signature: 'a', at: 100, end: null };
  const result = summarize([
    { index: 0, trace: trace([row, { ...row, at: 110, end: 140 }]) },
    { index: 1, trace: trace([row]) },
  ]);
  assert.equal(result.duplicateRpcCount, 1);
  assert.equal(result.rpcWaterfall[0].durationMs, null);
  assert.equal(result.rpcWaterfall[1].durationMs, 30);
  assert.equal(result.hostRpcDuration, null);
});
test('Profiler 埋点能穿过实际 Babel JSX 编译并保留 key', async () => {
  const babelRequire = createRequire(require.resolve('@vitejs/plugin-react'));
  const { transformSync } = babelRequire('@babel/core');
  const { transformWithEsbuild } = await import(require.resolve('vite'));
  const compiled = transformSync('const view = <Panel key="stable"><Child /></Panel>;', {
    configFile: false,
    babelrc: false,
    filename: '/packages/topos-app/src/test.tsx',
    parserOpts: { plugins: ['jsx'] },
    plugins: [profilerBabelPlugin],
  });
  const output = await transformWithEsbuild(compiled.code, 'diagnosis.jsx', {
    loader: 'jsx',
    jsx: 'automatic',
  });
  assert.match(output.code, /Profiler as R27gProfiler/);
  assert.match(compiled.code, /__r27gProfiler/);
  assert.match(compiled.code, /key: "stable"|"stable"/);
});

test('宿主计时使用 dispatch 墙钟耗时，入口不匹配时拒绝假装采集', async () => {
  const source =
    'export async function call(host, raw, disconnected) { const response = await dispatchControl(host, raw, disconnected.signal); return response; }';
  const instrumented = instrumentHostSource(source);
  const { transformWithEsbuild } = await import(require.resolve('vite'));
  const compiled = await transformWithEsbuild(instrumented, 'host.js', { loader: 'js' });
  assert.ok(compiled.code.includes('host-dispatch'));
  assert.throws(() => instrumentHostSource('export const changed = true;'));
});

test('文档解析前注入不会把 null 传给 MutationObserver，DOM 到达后开始采样', () => {
  const fixture = clockedWindow();
  try {
    const root = fixture.win.document.documentElement;
    root.remove();
    assert.doesNotThrow(() => fixture.win.__r27g.start());
    assert.equal(fixture.win.__r27g.status().reason, 'waiting-dom');
    fixture.win.document.append(root);
    fixture.win.__r27g.ready();
    fixture.tick(16);
    fixture.tick(400);
    assert.ok(fixture.win.__r27g.stop().frames.length >= 2);
  } finally {
    fixture.close();
  }
});

test('显式业务 target 缺失时不能用 body 代替并宣称稳定', () => {
  const fixture = clockedWindow();
  try {
    fixture.win.__r27g.start({ selector: '[data-missing-content]' });
    fixture.win.__r27g.ready();
    fixture.tick(500);
    assert.equal(fixture.win.__r27g.status().reason, 'missing-target');
    assert.equal(fixture.win.__r27g.stop().stableMs, null);
  } finally {
    fixture.close();
  }
});

test('Vite 在同进程先解析 serve 会污染 build，显式生产环境后才是真生产', async () => {
  const { resolveConfig } = await import(require.resolve('vite'));
  const previous = process.env.NODE_ENV;
  try {
    delete process.env.NODE_ENV;
    await resolveConfig({ configFile: false, envFile: false }, 'serve');
    const polluted = await resolveConfig(
      { configFile: false, envFile: false },
      'build',
      'production',
      'production',
    );
    assert.equal(polluted.isProduction, false);
    process.env.NODE_ENV = 'production';
    const correct = await resolveConfig(
      { configFile: false, envFile: false },
      'build',
      'production',
      'production',
    );
    assert.equal(correct.isProduction, true);
  } finally {
    if (previous === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = previous;
    }
  }
});
