// 探针 4：登录态落盘。写入会话级 Cookie、持久 Cookie、localStorage，关闭后重启看哪些还在。
// 每个用例两段：第一段写入并按指定方式关闭，第二段用同样的参数重启后读取。
// 用法：node p4-persistence.mjs            # 跑全部用例
//       ONLY=2,4 node p4-persistence.mjs   # 只跑指定编号
import {
  ensureGone,
  loadPw,
  log,
  mainProc,
  profileDir,
  sleep,
  startServer,
  waitGone,
} from './common.mjs';
import { candidateOptions, explicitOptions } from './launch-options.mjs';

const { chromium, version } = loadPw();
log('playwright-core', version);

const RESTORE = '--restore-last-session';
const SILENT = ['--silent-launch', '--profile-directory=Default'];

const closers = {
  /** Playwright 的正常关闭：发 Browser.close，再等进程退出。 */
  contextClose: (ctx) => ctx.close(),
  /** 先关掉所有标签页（窗口随之消失），再正常关闭。 */
  closePagesFirst: async (ctx) => {
    await Promise.all(ctx.pages().map((p) => p.close()));
    await ctx.close();
  },
  /** 写完立刻强杀，模拟崩溃或被 SIGKILL 打断。 */
  sigkill: async (ctx, dir) => {
    process.kill(mainProc(dir).pid, 'SIGKILL');
    await ctx.close().catch(() => {});
  },
  /** 发 SIGTERM 后等进程自己退出。 */
  sigterm: async (ctx, dir) => {
    process.kill(mainProc(dir).pid, 'SIGTERM');
    await waitGone(dir);
    await ctx.close().catch(() => {});
  },
};

const CASES = [
  { id: 1, name: '自拟参数，不带会话恢复，正常关闭', extra: [], close: 'contextClose' },
  { id: 2, name: '自拟参数，带会话恢复，正常关闭', extra: [RESTORE], close: 'contextClose' },
  { id: 3, name: '自拟参数，带会话恢复，写完立刻强杀', extra: [RESTORE], close: 'sigkill' },
  {
    id: 4,
    name: '自拟参数，带会话恢复，静默启动，正常关闭',
    extra: [RESTORE, ...SILENT],
    close: 'contextClose',
  },
  {
    id: 5,
    name: '保留默认参数（黑名单），带会话恢复，正常关闭',
    extra: [RESTORE],
    close: 'contextClose',
    blacklist: true,
  },
  {
    id: 6,
    name: '自拟参数，带会话恢复，先关标签页再关闭',
    extra: [RESTORE],
    close: 'closePagesFirst',
  },
  { id: 7, name: '自拟参数，带会话恢复，SIGTERM 后等退出', extra: [RESTORE], close: 'sigterm' },
  {
    id: 8,
    name: '自拟参数，不带会话恢复，静默启动，正常关闭',
    extra: SILENT,
    close: 'contextClose',
  },
  // 下面两条在写入后先等 35 秒再杀：Chrome 的 Cookie 库大约每 30 秒落一次盘，
  // 这里刻意拉开间隔，看定期落盘能救回多少。
  {
    id: 9,
    name: '自拟参数，带会话恢复，写入 35 秒后 SIGTERM',
    extra: [RESTORE],
    close: 'sigterm',
    settleMs: 35000,
  },
  {
    id: 10,
    name: '自拟参数，带会话恢复，写入 35 秒后强杀',
    extra: [RESTORE],
    close: 'sigkill',
    settleMs: 35000,
  },
];

function optionsFor(testCase, dir) {
  return testCase.blacklist
    ? candidateOptions(testCase.extra)
    : explicitOptions(dir, testCase.extra);
}

/** 静默启动时没有现成页面；这里统一新开一页，焦点问题由探针 3 单独回答。 */
async function firstPage(ctx) {
  return ctx.pages()[0] || (await ctx.newPage());
}

async function writePhase(testCase, dir, origin) {
  const ctx = await chromium.launchPersistentContext(dir, optionsFor(testCase, dir));
  const page = await firstPage(ctx);
  await page.goto(`${origin}/write`);
  await page.waitForFunction(() => globalThis.localStorage.getItem('ls') === 'L');
  const written = (await ctx.cookies(origin)).map((c) => `${c.name}(expires=${c.expires})`);
  await sleep(testCase.settleMs || 0);
  const t0 = Date.now();
  await closers[testCase.close](ctx, dir);
  const gone = await waitGone(dir);
  return { written, closeMs: Date.now() - t0, goneAfterCloseMs: gone };
}

async function readPhase(testCase, dir, origin) {
  const ctx = await chromium.launchPersistentContext(dir, optionsFor(testCase, dir));
  try {
    await sleep(1500); // 给会话恢复留时间把上次的标签页开出来，再数页面
    const restoredPages = ctx.pages().map((p) => p.url());
    const jar = (await ctx.cookies(origin)).map((c) => c.name).sort();
    const page = await firstPage(ctx);
    await page.goto(`${origin}/read`);
    const inPage = await page.evaluate(() => ({
      documentCookie: globalThis.document.cookie,
      localStorage: globalThis.localStorage.getItem('ls'),
    }));
    return { restoredPages, cookieJar: jar, ...inPage };
  } finally {
    await ctx.close();
    await waitGone(dir);
  }
}

const WRITE_HTML = `<h1>write</h1><script>
document.cookie = 'js_session=S; path=/';
document.cookie = 'js_persistent=P; path=/; max-age=86400';
localStorage.setItem('ls', 'L');
</script>`;
const server = await startServer({
  '/write': () => ({
    body: WRITE_HTML,
    headers: {
      'set-cookie': [
        'http_session=S; Path=/; HttpOnly',
        'http_persistent=P; Path=/; HttpOnly; Max-Age=86400',
      ],
    },
  }),
  '/read': '<h1>read</h1>',
});

const only = process.env.ONLY?.split(',').map(Number);
const summary = {};
try {
  for (const testCase of CASES) {
    if (!only || only.includes(testCase.id)) {
      const dir = profileDir(`p4-${testCase.id}`);
      const written = await writePhase(testCase, dir, server.a);
      const read = await readPhase(testCase, dir, server.a);
      log(`用例 ${testCase.id}：${testCase.name}`, { written, read });
      log(`用例 ${testCase.id} 兜底清场`, await ensureGone(dir));
      summary[`${testCase.id} ${testCase.name}`] =
        `cookie=[${read.cookieJar.join(',')}] localStorage=${read.localStorage} 恢复标签页=${read.restoredPages.length}`;
    }
  }
} finally {
  await server.close();
}
log('汇总', summary);
