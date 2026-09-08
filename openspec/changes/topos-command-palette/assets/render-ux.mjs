/**
 * 静态设计稿导出。**不连接 Topos 宿主，不读取任何真实会话**——稿子里的任务标题、
 * 工作区名与文件名都是虚构的示例数据。
 *
 * 用系统上已装的 Chrome 走 CDP，不引入 Playwright 依赖：这个仓库里没有装过
 * 浏览器自动化库，为出一次图而往根 `package.json` 里加一个几百兆的依赖不划算。
 *
 * 用法：node render-ux.mjs [只导出这一屏]
 */
/* global WebSocket: readonly */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCREENS = [
  { name: 'ux-01-default', file: 'ux-01-default.html' },
  { name: 'ux-02-search', file: 'ux-02-search.html' },
  { name: 'ux-03-commands', file: 'ux-03-commands.html' },
  { name: 'ux-04-states', file: 'ux-04-states.html' },
  { name: 'ux-05-row-actions', file: 'ux-05-row-actions.html' },
  { name: 'ux-06-dark', file: 'ux-06-dark.html' },
  { name: 'ux-07-narrow', file: 'ux-07-narrow.html' },
  { name: 'ux-08-keyboard', file: 'ux-08-keyboard.html' },
];

const profile = mkdtempSync(join(tmpdir(), 'topos-ux-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=9333',
  '--hide-scrollbars',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  `--user-data-dir=${profile}`,
  'about:blank',
]);
chrome.stderr.on('data', () => {});

async function browserSocket() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:9333/json/version');
      return (await response.json()).webSocketDebuggerUrl;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error('Chrome 没有在 15 秒内打开调试端口。');
}

function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let next = 0;
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', () => resolve());
    socket.addEventListener('error', () => reject(new Error('CDP 连接失败。')));
  });
  socket.addEventListener('message', (event) => {
    const body = JSON.parse(event.data);
    const slot = pending.get(body.id);
    if (!slot) {
      return;
    }
    pending.delete(body.id);
    if (body.error) {
      slot.reject(new Error(`${body.error.message}`));
    } else {
      slot.resolve(body.result);
    }
  });
  return {
    ready,
    close: () => socket.close(),
    send(method, params = {}, sessionId) {
      next += 1;
      const id = next;
      const message = { id, method, params, ...(sessionId ? { sessionId } : {}) };
      socket.send(JSON.stringify(message));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
  };
}

const only = process.argv[2];
const cdp = connect(await browserSocket());
await cdp.ready;
try {
  for (const screen of SCREENS.filter((one) => !only || one.name === only)) {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const viewport = screen.viewport ?? { width: 1440, height: 1000 };
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { ...viewport, deviceScaleFactor: 2, mobile: false },
      sessionId,
    );
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    const url = new URL(screen.file, import.meta.url).href;
    await cdp.send('Page.navigate', { url }, sessionId);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const probe = await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(async () => {
          await document.fonts.ready;
          const board = document.querySelector('.board').getBoundingClientRect();
          // 窄窗口那一屏里，真正要守的是 430 宽的窗口本身（.frame），不是画板。
          const frame = document.querySelector('.frame');
          const measured = frame ?? document.documentElement;
          const viewport = frame ? frame.clientWidth : innerWidth;
          return JSON.stringify({
            box: { x: board.x + scrollX, y: board.y + scrollY, width: board.width, height: board.height },
            overflow: measured.scrollWidth > viewport,
            viewport,
            content: measured.scrollWidth,
          });
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    const report = JSON.parse(probe.result.value);
    if (report.overflow) {
      throw new Error(`${screen.name}: 横向溢出 ${JSON.stringify(report)}`);
    }
    const shot = await cdp.send(
      'Page.captureScreenshot',
      {
        format: 'png',
        captureBeyondViewport: true,
        clip: { ...report.box, scale: 2 },
      },
      sessionId,
    );
    const out = fileURLToPath(new URL(`${screen.name}.png`, import.meta.url));
    writeFileSync(out, Buffer.from(shot.data, 'base64'));
    /*
     * 按 2 倍渲染再下采样回 CSS 尺寸：直接出 1 倍图，中文小字的笔画会掉一半；
     * 直接留 2 倍图，八张要占 6 MB，而这些图是要随仓走的。`sips` 是 macOS 自带的，
     * 与上面写死的 Chrome 路径同一个前提；没有它就留着 2 倍图，不让出图整个失败。
     */
    const shrunk = spawnSync('sips', ['--resampleWidth', String(report.box.width), out]);
    if (shrunk.status !== 0) {
      process.stdout.write(`${screen.name}: 未能下采样（缺少 sips），保留 2 倍图\n`);
    }
    process.stdout.write(`${screen.name}: ${JSON.stringify(report)}\n`);
    await cdp.send('Target.closeTarget', { targetId });
  }
} finally {
  cdp.close();
  chrome.kill();
  // Chrome 退出前还在往 profile 里写，删早了会 ENOTEMPTY；这一步失败无关紧要。
  await new Promise((resolve) => setTimeout(resolve, 400));
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* 临时目录留给系统回收。 */
  }
}
