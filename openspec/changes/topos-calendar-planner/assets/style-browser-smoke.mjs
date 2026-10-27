import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const app = path.join(root, 'packages/topos-app');
const assets = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(app, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
const { chromium } = require('playwright');
const { ToposHost } = await import(
  pathToFileURL(path.join(root, 'packages/topos-host/dist/host.js')).href
);
const { dispatchControl } = await import(
  pathToFileURL(path.join(root, 'packages/topos-host/dist/control.js')).href
);
const home = await mkdtemp(path.join(tmpdir(), 'topos-calendar-smoke-'));
const host = new ToposHost({ home, homedir: home, env: {} });
const markup = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module">
import 'antd/dist/reset.css';import React from 'react'; import {createRoot} from 'react-dom/client';
import {ConfigProvider} from 'antd'; import zhCN from 'antd/locale/zh_CN';
import {antdTheme} from '/src/shared/theme/antd-theme.ts';
import {AppStatics} from '@topos/ui/shared/ui/app-statics.js';
import {CalendarPage} from '@topos/plugin-calendar/surface/ui/CalendarPage.js';
import {CalendarReminders} from '@topos/plugin-calendar/surface/ui/CalendarReminders.js';
import '/src/shared/theme/tokens.css';
const scheme=new URLSearchParams(location.search).get('scheme')==='dark'?'dark':'light';
globalThis.document.documentElement.dataset.scheme=scheme;
globalThis.window.notices=[];
const bridge={call:async(method,params)=>{const r=await fetch('/calendar-test-rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});const v=await r.json();if(v.error)throw new Error(v.error.message);return v.result;}};
const content=React.createElement(React.Fragment,null,React.createElement('h1',null,'日历'),React.createElement(CalendarPage,{bridge,workspaces:[],onCompose:(prompt)=>globalThis.window.promptSent=prompt}),React.createElement(CalendarReminders,{bridge,onOpen:()=>{},notifications:{deliver:async(payload)=>{globalThis.window.notices.push(payload);return true;},requestPermission:async()=>true}}));
createRoot(globalThis.document.getElementById('root')).render(React.createElement(ConfigProvider,{locale:zhCN,theme:antdTheme(scheme,15),button:{autoInsertSpace:false}},React.createElement(AppStatics,null,content)));
</script><style>:root{--font:system-ui,sans-serif}html,body,#root{height:auto;overflow:visible;background:hsl(var(--card))}#root{padding:28px;box-sizing:border-box}h1{font-size:var(--fs-2xl);margin:0 0 20px} @media(max-width:560px){#root{padding:20px}}</style></html>`;
const server = await createServer({
  root: app,
  configFile: false,
  cacheDir: path.join(home, 'vite-cache'),
  optimizeDeps: {
    entries: [],
    include: ['react', 'react-dom/client', 'antd', '@phosphor-icons/react'],
  },
  plugins: [
    react(),
    {
      name: 'calendar-smoke-rpc',
      configureServer(vite) {
        vite.middlewares.use('/calendar-style-preview.html', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await vite.transformIndexHtml('/calendar-style-preview.html', markup));
          } catch (error) {
            next(error);
          }
        });
        vite.middlewares.use('/calendar-test-rpc', async (req, res) => {
          let body = '';
          for await (const chunk of req) {
            body += chunk;
          }
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(await dispatchControl(host, JSON.parse(body))));
        });
      },
    },
  ],
  resolve: { alias: { '@': path.join(app, 'src') } },
  server: { host: '127.0.0.1', port: 5189, strictPort: true },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const url = 'http://127.0.0.1:5189/calendar-style-preview.html';
  const { calendarStore } = await import(
    pathToFileURL(path.join(root, 'packages/topos-plugin-calendar/dist/node/index.js')).href
  );
  const store = calendarStore(host.process.docs, host.userId);
  const now = new Date();
  const month = now.toISOString().slice(0, 7);
  const today = now.getDate();
  const entries = [
    [today, '完成项目方案评审并确认下阶段交付时间', 'high'],
    [today, '团队例会', 'normal'],
    [today, '整理参考资料', 'low'],
    [today, '归档评审纪要', 'low'],
    [3, '提交项目方案', 'high'],
    [8, '团队周会', 'normal'],
    [8, '查阅参考资料', 'low'],
    [16, '更新产品文档', 'normal'],
    [22, '产品进度讨论', 'normal'],
    [30, '确认下一阶段交付时间', 'high'],
  ];
  for (const [date, title, priority] of entries) {
    await store.save({
      title,
      date: `${month}-${String(date).padStart(2, '0')}`,
      priority,
      notes:
        date === today && priority === 'high'
          ? '确认交付范围与负责人，整理评审结论和下一阶段的执行安排。'
          : '',
      dueAt:
        date === today
          ? new Date(`${month}-${String(date).padStart(2, '0')}T18:00:00`).getTime()
          : null,
      status: date === 16 ? 'done' : 'open',
    });
  }
  for (const [scheme, width] of [
    ['light', 1300],
    ['dark', 1300],
    ['light', 430],
    ['dark', 430],
  ]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${url}?scheme=${scheme}`);
    await page.getByRole('button', { name: /完成项目方案评审并确认下阶段交付时间/ }).waitFor();
    await page.screenshot({
      animations: 'disabled',
      path: path.join(assets, `style-month-${scheme}-${width}.png`),
      fullPage: true,
    });
    await page.getByRole('button', { name: /完成项目方案评审并确认下阶段交付时间/ }).click();
    await page.getByRole('button', { name: '返回月历' }).waitFor();
    await page.screenshot({
      animations: 'disabled',
      path: path.join(assets, `style-detail-${scheme}-${width}.png`),
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
      true,
    );
  }
  await page.emulateMedia({ media: 'screen' });
  const touchPage = await browser.newPage({
    viewport: { width: 430, height: 1000 },
    isMobile: true,
    hasTouch: true,
  });
  await touchPage.goto(`${url}?scheme=dark`);
  await touchPage.getByRole('button', { name: /完成项目方案评审并确认下阶段交付时间/ }).click();
  await touchPage.getByRole('tab', { name: '当日', selected: true }).waitFor();
  const trigger = touchPage.getByRole('button', {
    name: '更多操作：完成项目方案评审并确认下阶段交付时间',
  });
  const rect = await trigger.boundingBox();
  assert.ok(rect.width >= 44 && rect.height >= 44);
  await trigger.click();
  await touchPage.getByRole('menuitem', { name: '编辑事项' }).waitFor();
  await touchPage.screenshot({
    path: path.join(assets, 'style-touch-dark-430.png'),
    animations: 'disabled',
    fullPage: true,
  });
  await touchPage.close();
  assert.deepEqual(errors, []);
  process.stdout.write('风格审核：亮暗宽窄、当日选中与触屏入口验收完成。');
} finally {
  await browser?.close();
  await server.close();
  host.dispose();
  const resolved = path.resolve(home);
  assert.ok(
    resolved.startsWith(path.resolve(tmpdir()) + path.sep) &&
      path.basename(resolved).startsWith('topos-calendar-smoke-'),
  );
  await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
