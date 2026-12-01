import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { listenR30Server, r30PageOptions, r30ViteConfig } from './r30-browser-support.mjs';

test('监听等待内核就绪并使用实际动态端口，不走 Vite 默认端口回落', async () => {
  const http = new EventEmitter();
  let ready;
  const calls = [];
  http.listen = (port, host, callback) => {
    calls.push([port, host]);
    ready = callback;
  };
  http.address = () => ({ address: '127.0.0.1', family: 'IPv4', port: 49231 });
  const server = {
    httpServer: http,
    listen: async () => undefined,
    resolvedUrls: { local: ['http://127.0.0.1:5173/'] },
  };
  let finished = false;
  const pending = listenR30Server(server).then((base) => {
    finished = true;
    return base;
  });
  await Promise.resolve();
  assert.equal(finished, false);
  assert.deepEqual(calls, [[0, '127.0.0.1']]);
  ready();
  assert.equal(await pending, 'http://127.0.0.1:49231/');
});

test('监听被拒绝时保留原错误，不发布伪造的服务地址', async () => {
  const denied = Object.assign(new Error('监听被拒绝'), { code: 'EPERM' });
  const http = new EventEmitter();
  http.listen = () => queueMicrotask(() => http.emit('error', denied));
  await assert.rejects(
    listenR30Server({
      httpServer: http,
      listen: async () => undefined,
      resolvedUrls: { local: ['http://127.0.0.1:5173/'] },
    }),
    (error) => error === denied,
  );
});

test('查询参数中的窄窗宽度成为 Playwright 整数视口', () => {
  for (const width of ['430', '1200', 430, undefined]) {
    const options = r30PageOptions({ width });
    assert.equal(Number.isInteger(options.viewport.width), true);
    assert.equal(options.viewport.width, Number(width ?? 1200));
  }
});

test('真实依赖扫描只遍历 R30 夹具的导入图，不误读其它预览别名', { timeout: 60000 }, async () => {
  const require = createRequire(new URL('../packages/topos-app/package.json', import.meta.url));
  const { resolveConfig, optimizeDeps } = await import(pathToFileURL(require.resolve('vite')).href);
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'topos-r30-scan-'));
  try {
    const config = await resolveConfig(
      { ...(await r30ViteConfig(cacheDir)), logLevel: 'silent' },
      'serve',
    );
    const metadata = await optimizeDeps(config, true);
    assert.ok(metadata.optimized.react);
    assert.ok(metadata.optimized['react-dom/client']);
    assert.ok(metadata.optimized.antd);
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
});
