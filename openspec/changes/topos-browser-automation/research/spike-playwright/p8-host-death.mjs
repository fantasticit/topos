// 探针 8（补充）：管道模式下，宿主进程被强杀后浏览器会怎样。
// 父进程起一个子进程去启动浏览器并写入 Cookie，然后 SIGKILL 子进程，
// 观察浏览器是否自己退出、多久退出，再重启读回 Cookie 看有没有落盘。
// 用法：node p8-host-death.mjs
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  chromeProcs,
  ensureGone,
  loadPw,
  log,
  profileDir,
  sleep,
  startServer,
  waitGone,
} from './common.mjs';
import { explicitOptions } from './launch-options.mjs';

const { chromium, version } = loadPw();
const RESTORE = ['--restore-last-session'];

/** 子进程：启动浏览器、访问写 Cookie 的页面、报告就绪，然后一直挂着等被杀。 */
async function childMain(dir, url) {
  const ctx = await chromium.launchPersistentContext(dir, explicitOptions(dir, RESTORE));
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(url);
  process.stdout.write('READY\n');
  await sleep(600000);
}

function waitForReady(child) {
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('READY')) {
        resolve();
      }
    });
    child.on('exit', (code) => reject(new Error(`子进程提前退出：${code}`)));
  });
}

async function parentMain() {
  log('playwright-core', version);
  const dir = profileDir('p8');
  const server = await startServer({
    '/write': () => ({
      body: '<h1>write</h1>',
      headers: {
        'set-cookie': ['http_session=S; Path=/', 'http_persistent=P; Path=/; Max-Age=86400'],
      },
    }),
  });
  try {
    const self = fileURLToPath(import.meta.url);
    const child = spawn(process.execPath, [self, 'child', dir, `${server.a}/write`], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.on('error', () => {});
    await waitForReady(child).catch((error) => log('子进程', error.message));
    log('强杀宿主前的浏览器进程数', chromeProcs(dir).length);
    child.removeAllListeners('exit');
    child.kill('SIGKILL');
    log('宿主被强杀后浏览器全部退出耗时(ms，-1 表示 15 秒内没退)', await waitGone(dir));
    log('兜底清场', await ensureGone(dir));

    const ctx = await chromium.launchPersistentContext(dir, explicitOptions(dir, RESTORE));
    const names = (await ctx.cookies(server.a)).map((c) => c.name).sort();
    log('重启后读到的 Cookie', names);
    await ctx.close();
    await waitGone(dir);
    log('兜底清场', await ensureGone(dir));
  } finally {
    await server.close();
  }
}

if (process.argv[2] === 'child') {
  await childMain(process.argv[3], process.argv[4]);
} else {
  await parentMain();
}
