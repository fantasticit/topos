import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const app = path.join(root, 'packages/topos-app');
const assets = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(app, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
const { chromium } = require('playwright');
const cache = await mkdtemp(path.join(tmpdir(), 'topos-pet-notice-'));
const markup = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module">
import 'antd/dist/reset.css';import React from 'react';import {createRoot} from 'react-dom/client';import {ConfigProvider} from 'antd';
import {TurnProcessSummary} from '/src/features/conversation/ui/transcript/TurnProcessSummary.tsx';
import {antdTheme} from '/src/shared/theme/antd-theme.ts';import '/src/shared/theme/tokens.css';
const scheme=new URLSearchParams(location.search).get('scheme')||'light';globalThis.document.documentElement.dataset.scheme=scheme;
createRoot(globalThis.document.getElementById('root')).render(React.createElement(ConfigProvider,{theme:antdTheme(scheme,15)},React.createElement(React.Fragment,null,
React.createElement(TurnProcessSummary,{count:2,durationMs:12000},React.createElement('div',null,'读取日历 · 实际完成事项',React.createElement('br'),'读取日历 · 尚未完成安排')),
React.createElement('h2',null,'10 月日程回顾'),React.createElement('p',null,'实际完成与未完成事项分别整理，过程记录可在上方展开查看。'))));
</script><style>html,body,#root{height:auto;overflow:visible;background:hsl(var(--card))}#root{padding:28px}h2{margin-top:24px;font-size:var(--fs-xl)}p{color:hsl(var(--subtle))}</style>`;
const server = await createServer({
  root: app,
  configFile: false,
  cacheDir: cache,
  resolve: { alias: { '@': path.join(app, 'src') } },
  optimizeDeps: {
    entries: [],
    include: ['react', 'react-dom/client', 'antd', '@phosphor-icons/react'],
  },
  plugins: [
    react(),
    {
      name: 'pet-notice-preview',
      configureServer(vite) {
        vite.middlewares.use('/process-record.html', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/process-record.html', markup));
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
  server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer.address();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 900, height: 420 },
    reducedMotion: 'reduce',
  });
  for (const [scheme, width] of [
    ['light', 900],
    ['dark', 900],
    ['light', 430],
    ['dark', 430],
  ]) {
    await page.setViewportSize({ width, height: 420 });
    await page.goto(`http://127.0.0.1:${address.port}/process-record.html?scheme=${scheme}`);
    const summary = page.getByRole('button', { name: /已完成/ });
    await summary.waitFor();
    assert.equal(await summary.getAttribute('aria-expanded'), 'false');
    await page.screenshot({
      path: path.join(assets, `process-record-${scheme}-${width}-closed.png`),
      animations: 'disabled',
    });
    await summary.press('Enter');
    assert.equal(await summary.getAttribute('aria-expanded'), 'true');
    await page.screenshot({
      path: path.join(assets, `process-record-${scheme}-${width}-open.png`),
      animations: 'disabled',
    });
    assert.equal(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
      true,
    );
  }
  process.stdout.write('过程摘要：亮暗宽窄、数量与键盘展开验证完成。');
} finally {
  await browser?.close();
  await server.close();
  const resolved = path.resolve(cache);
  assert.ok(
    resolved.startsWith(path.resolve(tmpdir()) + path.sep) &&
      path.basename(resolved).startsWith('topos-pet-notice-'),
  );
  await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
