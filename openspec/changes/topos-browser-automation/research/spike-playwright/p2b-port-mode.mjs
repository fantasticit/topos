// 探针 2b（对照组，也是第 8 项「退路」的代价）：自己启动 Chrome 并开回环调试端口，
// 再用 connectOverCDP 连上去。看 navigator.webdriver、提示条高度和监听端口。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHROME,
  chromeProcs,
  ensureGone,
  listeningPorts,
  loadPw,
  log,
  profileDir,
  sleep,
  startServer,
  waitGone,
} from './common.mjs';

const { chromium, version } = loadPw();
log('playwright-core', version);

async function waitForPortFile(dir) {
  const file = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 200; i += 1) {
    if (fs.existsSync(file)) {
      const [port, wsPath] = fs.readFileSync(file, 'utf8').trim().split('\n');
      if (port && wsPath) {
        return { port, wsPath };
      }
    }
    await sleep(50);
  }
  throw new Error('等不到 DevToolsActivePort');
}

const dir = profileDir('p2b');
const server = await startServer({
  '/': `<script>document.title = 'wd=' + navigator.webdriver</script><h1>port</h1>`,
});
const args = [
  `--user-data-dir=${dir}`,
  '--remote-debugging-port=0',
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank',
];
const child = spawn(CHROME, args, { stdio: 'ignore' });
try {
  const { port, wsPath } = await waitForPortFile(dir);
  log('DevToolsActivePort', { port, wsPath });
  const browser = await chromium.connectOverCDP(`ws://127.0.0.1:${port}${wsPath}`);
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(server.a);
  await sleep(1500); // 等提示条滑入（如果有的话）
  log(
    '页面内取值',
    await page.evaluate(() => ({
      atFirstScript: globalThis.document.title,
      webdriverNow: globalThis.navigator.webdriver,
      browserChromeHeight: globalThis.outerHeight - globalThis.innerHeight,
    })),
  );
  log('监听端口（lsof）', listeningPorts(chromeProcs(dir).map((p) => p.pid)) || '(空)');
  const session = await browser.newBrowserCDPSession();
  await session.send('Browser.close').catch(() => {});
  await browser.close().catch(() => {});
} finally {
  log('进程退出耗时(ms)', await waitGone(dir));
  log('兜底清场', await ensureGone(dir));
  child.unref();
  await server.close();
}
