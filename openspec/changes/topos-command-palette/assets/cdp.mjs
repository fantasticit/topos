/**
 * 一份最小的 Chrome DevTools Protocol 客户端。**设计稿导出与实现验收截图共用它**——
 * 两个脚本各带一份连接逻辑的下场，是其中一份先坏掉而没人发现。
 *
 * 用系统上已装的 Chrome，不引入 Playwright：本仓没有装过浏览器自动化库，为出图往根
 * `package.json` 里加一个几百兆的依赖不划算。
 */
/* global WebSocket: readonly */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function launchChrome(port, windowSize) {
  const profile = mkdtempSync(join(tmpdir(), 'topos-ux-'));
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${String(port)}`,
    ...(windowSize === undefined ? [] : [`--window-size=${windowSize}`]),
    '--hide-scrollbars',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${profile}`,
    'about:blank',
  ]);
  chrome.stderr.on('data', () => {});
  const cdp = connect(await browserSocket(port));
  await cdp.ready;
  return {
    cdp,
    async close() {
      cdp.close();
      chrome.kill();
      // Chrome 退出前还在往 profile 里写，删早了会 ENOTEMPTY；这一步失败无关紧要。
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        /* 临时目录留给系统回收。 */
      }
    },
  };
}

async function browserSocket(port) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/json/version`);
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
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    },
  };
}

/** 开一个标签页并按给定视口铺开；回一个只认这一页的小把手。 */
export async function openPage(cdp, { width, height, scale = 2 }) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  /*
   * **窗口尺寸与设备指标两个都要设。**
   *
   * `Emulation.setDeviceMetricsOverride` 只改 DOM 那一侧看到的视口：`innerWidth` 与
   * `getBoundingClientRect` 全都对得上，而 `Page.captureScreenshot` 走的是合成器，
   * 它按**窗口**尺寸出图。只设前者时，430 宽那张截出来的是宽屏布局，探针却一切正常
   * ——那次排查花的时间比写这个函数还长。
   */
  const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId });
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height } });
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: scale, mobile: false },
    sessionId,
  );
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  return {
    async goto(url, settleMs = 700) {
      await cdp.send('Page.navigate', { url }, sessionId);
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    },
    async evaluate(expression, awaitPromise = true) {
      const result = await cdp.send(
        'Runtime.evaluate',
        { expression, awaitPromise, returnByValue: true },
        sessionId,
      );
      if (result.exceptionDetails) {
        throw new Error(String(result.exceptionDetails.exception?.description ?? '页面脚本抛错'));
      }
      return result.result.value;
    },
    /**
     * 截一张图。
     *
     * **`beyondViewport` 默认开，截窄窗口时必须关。** 它会把视口临时撑到内容大小再重排
     * ——应用外壳有最小宽度，于是 430 宽的那一张会按 860 重新布局：媒体查询失效、
     * 侧栏展开、浮层按宽屏摆好，截出来的东西根本不是窄窗口的样子（实测踩过一次）。
     */
    async screenshot(clip, { beyondViewport = true } = {}) {
      const shot = await cdp.send(
        'Page.captureScreenshot',
        { format: 'png', captureBeyondViewport: beyondViewport, ...(clip ? { clip } : {}) },
        sessionId,
      );
      return Buffer.from(shot.data, 'base64');
    },
    close: () => cdp.send('Target.closeTarget', { targetId }),
  };
}
