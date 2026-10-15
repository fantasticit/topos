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
const markup = `<!doctype html><html lang="zh-CN" data-surface="desktop-pet"><meta charset="utf-8"><div id="root"></div><script type="module">
import 'antd/dist/reset.css';import React from 'react';import {createRoot} from 'react-dom/client';import {ConfigProvider} from 'antd';
import {StandaloneDesktopPet} from '/src/features/conversation/ui/composer/StandaloneDesktopPet.tsx';
import {standalonePetSnapshotOf} from '/src/platform/desktop/standalone-pet-window.ts';
import {antdTheme} from '/src/shared/theme/antd-theme.ts';import '/src/shared/theme/tokens.css';
const scheme=new URLSearchParams(location.search).get('scheme')||'light';const petScale=Number(new URLSearchParams(location.search).get('scale')||1);globalThis.document.documentElement.dataset.scheme=scheme;
const ok=async()=>true;
createRoot(globalThis.document.getElementById('root')).render(React.createElement(ConfigProvider,{theme:antdTheme(scheme,15)},React.createElement(StandaloneDesktopPet,{
initialSnapshot:{visible:true,selectedPetId:'mai-senpai',petScale,phase:'idle',notices:[{id:'demo',title:'方案评审与交付安排',detail:'10月5日 18:00 截止',message:'提醒你，“方案评审”需要在10月5日18:00前完成。'}]},
snapshotOf:standalonePetSnapshotOf,channelName:'topos.preview.pet',onShowMain:async()=>{globalThis.window.opened=true;return true;},onHitRegion:async r=>{globalThis.window.hit=r;return true;},onInputBusy:ok,onClose:ok,onRestoreVisibility:ok,onWindowResize:ok,
windowPort:{geometry:async()=>null,moveTo:ok}})));
</script>`;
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
        vite.middlewares.use('/pet-chat.html', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/pet-chat.html', markup));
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
    viewport: { width: 248, height: 292 },
    reducedMotion: 'reduce',
  });
  for (const [scheme, scale, width, height] of [
    ['light', 1, 248, 292],
    ['dark', 1, 248, 292],
    ['dark', 0.7, 248, 235],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(
      `http://127.0.0.1:${address.port}/pet-chat.html?scheme=${scheme}&scale=${scale}`,
    );
    const notice = page.getByRole('button', { name: /查看提醒：.*方案评审/ });
    await notice.waitFor();
    await page.waitForFunction(
      () =>
        globalThis.document.querySelector('[data-pet-ready="true"], [data-pet-frame]') ||
        [...globalThis.document.querySelectorAll('video[data-pet-front="true"]')].some(
          (video) => video.readyState >= 2,
        ),
    );
    await page.waitForLoadState('networkidle');
    await page.screenshot({
      path: path.join(assets, `pet-chat-${scheme}-${scale}.png`),
      animations: 'disabled',
    });
    const rect = await notice.boundingBox();
    assert.ok(
      rect &&
        rect.x >= 0 &&
        rect.y >= 0 &&
        rect.x + rect.width <= width &&
        rect.y + rect.height <= height,
    );
    await notice.click();
    assert.equal(await page.evaluate(() => globalThis.window.opened), true);
    const hit = await page.evaluate(() => globalThis.window.hit);
    assert.ok(
      hit.x <= rect.x &&
        hit.y <= rect.y &&
        hit.x + hit.width >= rect.x + rect.width &&
        hit.y + hit.height >= rect.y + rect.height,
    );
  }
  process.stdout.write(
    '真实桌宠组件：亮暗提示、点击和原生命中区域几何通过。未声称原生窗口端到端验收。',
  );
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
