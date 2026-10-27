import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
const entry = path.join(app, 'calendar-smoke.html');
await writeFile(
  entry,
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script type="module">
import React from 'react'; import {createRoot} from 'react-dom/client';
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
</script><style>html,body,#root{height:auto;overflow:visible;background:hsl(var(--card))}#root{padding:28px;box-sizing:border-box}h1{font-size:var(--fs-2xl);margin:0 0 20px} @media(max-width:560px){#root{padding:20px}}</style></html>`,
);
const server = await createServer({
  root: app,
  configFile: false,
  cacheDir: path.join(home, 'vite-cache'),
  optimizeDeps: { entries: ['calendar-smoke.html'] },
  plugins: [
    react(),
    {
      name: 'calendar-smoke-rpc',
      configureServer(vite) {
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
  const url = 'http://127.0.0.1:5189/calendar-smoke.html';
  await page.goto(url);
  await page.getByRole('button', { name: '新建事项', exact: true }).click();
  const title = '完成项目方案评审并整理下一阶段的行动安排';
  await page.getByLabel('事项名称', { exact: true }).fill(title);
  const pad = (value) => String(value).padStart(2, '0');
  const dayOf = (date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const day = dayOf(new Date());
  const timeOf = (date) => `${dayOf(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  await page.getByLabel('计划日期', { exact: true }).fill(day);
  await page.getByLabel('计划日期', { exact: true }).press('Enter');
  await page.getByLabel('截止时间', { exact: true }).fill(timeOf(new Date(Date.now() + 3600000)));
  await page.getByLabel('截止时间', { exact: true }).press('Enter');
  await page.getByLabel('截止时间', { exact: true }).press('Tab');
  await page.getByLabel('提醒时间', { exact: true }).fill(timeOf(new Date(Date.now() - 60000)));
  await page.getByLabel('提醒时间', { exact: true }).press('Enter');
  await page.getByLabel('提醒时间', { exact: true }).press('Tab');
  await page.getByLabel('优先级', { exact: true }).click();
  await page.getByLabel('优先级', { exact: true }).press('ArrowUp');
  await page.getByLabel('优先级', { exact: true }).press('Enter');
  await page.getByLabel('备注', { exact: true }).fill('整理评审结论，明确后续事项的责任与优先级。');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: title, exact: true }).waitFor();
  const read = async () =>
    JSON.parse(await host.process.docs.read(`users/${host.userId}/calendar/items.json`));
  assert.equal((await read()).items.length, 1);
  assert.equal((await read()).items[0].priority, 'high');
  await page.reload();
  await page.getByRole('region', { name: '事项提醒', exact: true }).waitFor();
  await page.getByRole('button', { name: '标记已读', exact: true }).click();
  await page.getByRole('region', { name: '事项提醒', exact: true }).waitFor({ state: 'hidden' });
  await page.screenshot({
    animations: 'disabled',
    path: path.join(assets, 'refined-light.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: title, exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.waitForFunction(() => {
    const dialog = globalThis.document.querySelector('[role="dialog"]');
    return (
      dialog &&
      globalThis.getComputedStyle(dialog).opacity === '1' &&
      !/ant-zoom-(appear|enter)/.test(dialog.className)
    );
  });
  await page.getByRole('button', { name: '保存', exact: true }).waitFor();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(assets, 'refined-editor-light.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.goto(`${url}?scheme=dark`);
  await page.getByRole('button', { name: title, exact: true }).waitFor();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(assets, 'refined-dark.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: title, exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.waitForFunction(() => {
    const dialog = globalThis.document.querySelector('[role="dialog"]');
    return (
      dialog &&
      globalThis.getComputedStyle(dialog).opacity === '1' &&
      !/ant-zoom-(appear|enter)/.test(dialog.className)
    );
  });
  await page.getByRole('button', { name: '保存', exact: true }).waitFor();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(assets, 'refined-editor-dark.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 430, height: 900 });
  await page.screenshot({
    animations: 'disabled',
    path: path.join(assets, 'refined-narrow.png'),
    fullPage: true,
  });
  assert.equal(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    ),
    false,
  );
  await page.getByRole('button', { name: title, exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await page.waitForFunction(() => {
    const dialog = globalThis.document.querySelector('[role="dialog"]');
    return (
      dialog &&
      globalThis.getComputedStyle(dialog).opacity === '1' &&
      !/ant-zoom-(appear|enter)/.test(dialog.className)
    );
  });
  await page.getByRole('button', { name: '保存', exact: true }).waitFor();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(assets, 'refined-editor-narrow.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '标记完成', exact: true }).click();
  await page.getByRole('button', { name: '重新打开', exact: true }).waitFor();
  assert.equal((await read()).items[0].status, 'done');
  await page.getByRole('button', { name: '更多操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '回顾本月', exact: true }).click();
  assert.ok((await page.evaluate(() => globalThis.window.promptSent)).includes(day.slice(0, 7)));
  assert.deepEqual(errors, []);
  process.stdout.write(
    'C03 浏览器验证通过：创建、持久化、补提醒、确认、弹窗取消、完成、AI 入口；亮暗与430px截图已保存。\n',
  );
} finally {
  await browser?.close();
  await server.close();
  host.dispose();
  await rm(entry);
  const resolved = path.resolve(home);
  assert.ok(
    resolved.startsWith(path.resolve(tmpdir()) + path.sep) &&
      path.basename(resolved).startsWith('topos-calendar-smoke-'),
  );
  await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
