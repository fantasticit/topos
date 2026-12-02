/* eslint-env browser */
// 独立取证工具：只在沙箱外启动浏览器；所有实验改动仅在 Vite 内存或页面中。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import {
  installEvents,
  installSnapshot,
  startFrames,
  installCascadeProbe,
} from './r27i-probe-page.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const require = createRequire(path.join(app, 'package.json'));
const variants = ['baseline', 'no-motion', 'transition-all'];
const variant = process.env.R27I_VARIANT ?? 'baseline';
const target = process.env.R27I_TARGET ?? 'model';
const readMode = process.env.R27I_READ ?? 'geometry';
assert.ok(variants.includes(variant), '未知 R27I_VARIANT');
assert.ok(['model', 'terminal'].includes(target), '未知 R27I_TARGET');
assert.ok(['geometry', 'events'].includes(readMode), '未知 R27I_READ');
const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function experiment(source) {
  if (variant !== 'transition-all') {
    return source;
  }
  const changed = source.replace('transition-property: none;', 'transition-property: all;');
  assert.notEqual(changed, source, 'transition-all 必须命中真实定位根');
  return changed;
}

async function modelServer(listen = true) {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const { default: react } = await import(
    pathToFileURL(require.resolve('@vitejs/plugin-react')).href
  );
  const alias = {
    '@topos/ui': path.join(root, 'packages/topos-ui/src'),
    '@': path.join(app, 'src'),
  };
  for (const [name, file] of Object.entries({
    protocol: 'protocol/index.ts',
    thinking: 'model/thinking.ts',
    'plugin-commands': 'plugin/commands.ts',
    observability: 'observability/index.ts',
  })) {
    alias[`@topos/core/${name}`] = path.join(root, 'packages/topos-core/src', file);
  }
  for (const name of ['plugin-contract', 'plugin-ui-api', 'doctor']) {
    alias[`@topos/${name}`] = path.join(root, `packages/topos-${name}/src/index.ts`);
  }
  for (const name of ['react', 'react-dom', 'antd', '@phosphor-icons/react']) {
    const resolver =
      name === '@phosphor-icons/react'
        ? createRequire(path.join(root, 'packages/topos-plugin-assistant-channels/package.json'))
        : require;
    alias[name] = path.dirname(resolver.resolve(`${name}/package.json`));
  }
  const server = await createServer({
    root,
    configFile: false,
    cacheDir: `/private/tmp/topos-r27i-probe-${variant}`,
    logLevel: 'silent',
    ...(listen ? {} : { optimizeDeps: { noDiscovery: true, include: [] } }),
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    plugins: [
      {
        name: 'r27i-experiment',
        enforce: 'pre',
        transform(source, id) {
          if (
            id.split('?')[0].endsWith('/topos-ui/src/features/models/ui/composer-model.module.css')
          ) {
            return experiment(source);
          }
        },
      },
      react(),
    ],
    server: { host: '127.0.0.1', port: 0, middlewareMode: !listen },
  });
  if (listen) {
    await server.listen();
  }
  return server;
}

async function captureCompositor(page, label) {
  if (!process.env.R27I_CAPTURE_DIR) {
    return async () => {};
  }
  const directory = path.resolve(process.env.R27I_CAPTURE_DIR);
  await mkdir(directory, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const pending = [];
  let index = 0;
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    pending.push(cdp.send('Page.screencastFrameAck', { sessionId }));
    const file = path.join(directory, `${label}-${index++}.png`);
    pending.push(writeFile(file, Buffer.from(data, 'base64')));
    emit({ type: 'compositor', label, file, metadata });
  });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  return async () => {
    await cdp.send('Page.stopScreencast');
    await Promise.all(pending);
    await cdp.detach();
  };
}

async function dump(page, label) {
  const data = await page.evaluate(() => ({
    frames: window.r27iProbe.frames,
    events: window.r27iEvents,
  }));
  assert.ok(
    data.frames.some((frame) => frame.menu),
    '采样中必须实际出现菜单',
  );
  // 回放每个样本，不按“首尾一致”过滤中间偏移帧。
  for (const row of data.frames) {
    emit({ label, ...row });
  }
  for (const row of data.events) {
    emit({ label, ...row });
  }
}

async function runModel(browser, base, scheme, width) {
  const label = `${variant}-${readMode}-${scheme}-${width}`;
  const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
  let stop = async () => {};
  try {
    page.on('pageerror', (error) => emit({ type: 'page-error', label, message: error.message }));
    page.on('response', (response) => {
      if (response.status() >= 400) {
        emit({ type: 'http-error', label, url: response.url(), status: response.status() });
      }
    });
    await page.addInitScript(installEvents);
    await page.addInitScript(installSnapshot);
    await page.addInitScript(installCascadeProbe);
    await page.route('**/r27i-rpc', (route) =>
      route.fulfill({
        json:
          route.request().postDataJSON().method === 'model.presentation.get'
            ? {
                revision: 1,
                grouping: 'provider',
                sourceOrder: [],
                hiddenProfileIds: [],
                groups: [],
              }
            : {},
      }),
    );
    await page.goto(`${base}tools/r27i-surface.html?scheme=${scheme}`);
    await page.locator('[data-plus-toggle]').click();
    await page.keyboard.press('Escape');
    if (variant === 'no-motion') {
      await page.addStyleTag({
        content:
          '.ant-dropdown, .ant-dropdown * { animation: none !important; transition: none !important; transform: none !important; opacity: 1 !important; }',
      });
    }
    stop = await captureCompositor(page, label);
    await page.evaluate(() => {
      window.r27iPhase = 'opening';
    });
    await page.evaluate(startFrames, { mode: readMode, count: 120 });
    await page.locator('[data-composer-model]').click();
    await page.waitForFunction(() => window.r27iProbe.done);
    await dump(page, label);
  } finally {
    await stop();
    await page.close();
  }
}

async function runTerminal(browser, settled) {
  const label = `terminal-${settled ? 'settled' : 'early'}-${readMode}`;
  const page = await browser.newPage({
    viewport: { width: 1100, height: 760 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  let stop = async () => {};
  const runId = randomUUID();
  try {
    page.on('pageerror', (error) => emit({ type: 'page-error', label, message: error.message }));
    page.on('response', (response) => {
      if (response.status() >= 400) {
        emit({ type: 'http-error', label, url: response.url(), status: response.status() });
      }
    });
    await page.addInitScript(installEvents);
    await page.addInitScript(installSnapshot);
    await page.addInitScript(installCascadeProbe);
    await page.goto(`http://127.0.0.1:4271/test/browser/r27a.html?runId=${runId}`);
    await page.waitForFunction(() => window.r27a?.ready);
    await page.getByRole('button', { name: '新建终端', exact: true }).first().click();
    await page.waitForFunction(() => window.r27a.activeTerminal);
    const input = page.locator('.xterm-helper-textarea').filter({ visible: true });
    await page.evaluate(() => window.r27a.activeTerminal.clearSelection());
    await input.focus();
    stop = await captureCompositor(page, label);
    await page.evaluate(() => {
      window.r27iPhase = 'before-open';
    });
    await page.evaluate(startFrames, { mode: readMode, count: 180 });
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menu').waitFor();
    if (settled) {
      await page.evaluate(
        () =>
          new Promise((resolve) => {
            let frames = 0;
            const observe = () => (++frames >= 12 ? resolve() : requestAnimationFrame(observe));
            requestAnimationFrame(observe);
          }),
      );
    }
    await page.evaluate(() => {
      window.r27iPhase = 'escape';
    });
    await page.keyboard.press('Escape');
    // 无焦点成功断言，不因旧用例超时而丢掉后续抢焦点的证据。
    await page.waitForFunction(() => window.r27iProbe.done);
    await dump(page, label);
    emit({
      type: 'terminal-result',
      label,
      ...(await page.evaluate(() => ({
        active: document.activeElement?.getAttribute('class'),
        terminalFocused: document.activeElement?.classList.contains('xterm-helper-textarea'),
        menuClass: document.querySelector('[role="menu"]')?.closest('.ant-dropdown')?.className,
        writes: window.r27a.writes,
      }))),
    });
  } finally {
    await stop();
    try {
      const endpoint = 'http://127.0.0.1:4271/__r27a/control';
      const response = await page.request.post(endpoint, {
        data: { runId, method: 'terminal.list' },
      });
      assert.ok(response.ok(), '清理必须成功读取本轮终端');
      for (const terminal of await response.json()) {
        const closed = await page.request.post(endpoint, {
          data: { runId, method: 'terminal.close', params: terminal },
        });
        assert.ok(closed.ok(), '本轮终端必须成功关闭');
      }
    } catch (error) {
      emit({ type: 'cleanup-error', message: error.message });
    }
    await page.close();
  }
}

if (process.argv.includes('--self-check') || process.argv.includes('--transform-check')) {
  const source = await readFile(
    path.join(root, 'packages/topos-ui/src/features/models/ui/composer-model.module.css'),
    'utf8',
  );
  experiment(source);
  if (process.argv.includes('--transform-check')) {
    const server = await modelServer(false);
    try {
      await server.transformRequest('/packages/topos-app/src/features/models/ui/ComposerModel.tsx');
      const result = await server.transformRequest(
        '/packages/topos-ui/src/features/models/ui/composer-model.module.css',
      );
      const expected = variant === 'transition-all' ? 'all' : 'none';
      assert.ok(
        result?.code.includes(`transition-property: ${expected};`),
        '实际 Vite CSS 转换必须命中真实根规则',
      );
      emit({
        type: 'transform-check',
        variant,
        result: '实际转换了包装组件与 UI 样式；未监听端口、未启动浏览器',
      });
    } finally {
      await server.close();
    }
  }
  emit({
    type: 'self-check',
    target,
    variant,
    readMode,
    result: '配置与实验命中校验通过；未启动浏览器',
  });
} else {
  const { chromium } = require('playwright');
  let server, browser;
  try {
    if (target === 'model') {
      server = await modelServer();
    }
    browser = await chromium.launch();
    emit({
      type: 'run',
      target,
      variant,
      readMode,
      browser: browser.version(),
      reducedMotion: 'reduce（模型）',
      node: process.version,
    });
    emit({
      type: 'environment',
      target,
      variant,
      readMode,
      browser: browser.version(),
      reducedMotion: target === 'model' ? 'reduce' : 'no-preference',
      node: process.version,
    });
    if (target === 'model') {
      for (const scheme of ['light', 'dark']) {
        for (const width of [1000, 420]) {
          await runModel(browser, server.resolvedUrls.local[0], scheme, width);
        }
      }
    } else {
      assert.equal(variant, 'baseline', '终端只支持 baseline 观察，不改变产品');
      await runTerminal(browser, false);
      await runTerminal(browser, true);
    }
  } finally {
    await browser?.close();
    await server?.close();
  }
}
