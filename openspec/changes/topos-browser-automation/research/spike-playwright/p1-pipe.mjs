// 探针 1：launchPersistentContext + executablePath + userDataDir 是否走管道、不监听任何调试端口。
import fs from 'node:fs';
import path from 'node:path';

import {
  CHROME,
  argsOf,
  chromeProcs,
  ensureGone,
  listeningPorts,
  loadPw,
  log,
  mainProc,
  openFds,
  profileDir,
  waitGone,
} from './common.mjs';

const { chromium, version } = loadPw();
const dir = profileDir('p1');
log('playwright-core', version);

const ctx = await chromium.launchPersistentContext(dir, {
  executablePath: CHROME,
  headless: false,
});
try {
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto('about:blank');
  const procs = chromeProcs(dir);
  const main = mainProc(dir);
  const args = argsOf(main.command);
  log('主进程 pid', main.pid);
  log('启动参数', args);
  log(
    '含 --remote-debugging-pipe',
    args.some((a) => a.startsWith('--remote-debugging-pipe')),
  );
  log(
    '含 --remote-debugging-port / --remote-debugging-address',
    args.filter((a) => /remote-debugging-(port|address)/.test(a)),
  );
  log(
    `该 profile 全部 ${procs.length} 个进程的 TCP 监听（lsof -iTCP -sTCP:LISTEN）`,
    listeningPorts(procs.map((p) => p.pid)) || '(空：没有任何监听端口)',
  );
  log('主进程 fd 0-4（调试管道在 fd 3 与 fd 4）', openFds(main.pid));
  log('DevToolsActivePort 文件是否存在', fs.existsSync(path.join(dir, 'DevToolsActivePort')));
} finally {
  await ctx.close();
  log('关闭后进程全部退出耗时(ms)', await waitGone(dir));
  log('兜底清场', await ensureGone(dir));
}
