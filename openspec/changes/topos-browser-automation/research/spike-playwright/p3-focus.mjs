// 探针 3：启动与开标签页时是否抢焦点（macOS）。
// 全程不停采样前台应用，按步骤汇报每一步里出现过的前台应用序列。
// 用法：VARIANT=<下面 VARIANTS 的键> node p3-focus.mjs
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import {
  FRONT_COMMAND,
  ensureGone,
  loadPw,
  log,
  mainProc,
  parseFront,
  profileDir,
  sleep,
  waitGone,
} from './common.mjs';
import { candidateOptions, explicitOptions } from './launch-options.mjs';

const run = promisify(execFile);
const { chromium, version } = loadPw();
const SILENT = ['--silent-launch', '--profile-directory=Default'];
const VARIANTS = {
  // 保留 Playwright 默认参数（只剔除黑名单）
  baseline: () => candidateOptions(),
  silent: () => candidateOptions(SILENT),
  nowindow: () => candidateOptions(['--no-startup-window']),
  // 参数表完全自拟
  'explicit-baseline': (dir) => explicitOptions(dir),
  'explicit-silent': (dir) => explicitOptions(dir, SILENT),
  'explicit-nowindow': (dir) => explicitOptions(dir, ['--no-startup-window']),
};
const variant = process.env.VARIANT || 'baseline';

const samples = [];
let step = '启动前';
let sampling = true;
async function sampleLoop() {
  while (sampling) {
    const { stdout } = await run('sh', ['-c', FRONT_COMMAND]).catch(() => ({ stdout: '' }));
    samples.push({ step, front: parseFront(stdout) });
    await sleep(40);
  }
}

/** 每一步里前台应用的去重序列。 */
function timeline() {
  const out = {};
  for (const { step: name, front } of samples) {
    out[name] ||= [];
    if (out[name].at(-1) !== front) {
      out[name].push(front);
    }
  }
  return out;
}

async function enter(name) {
  await sleep(1200); // 让上一步的窗口激活有时间体现在采样里
  step = name;
}

async function backgroundTab(ctx) {
  const browser = ctx.browser();
  if (!browser) {
    log('协议后台开页', '跳过：持久上下文拿不到浏览器对象');
    return;
  }
  const session = await browser.newBrowserCDPSession();
  const [page] = await Promise.all([
    ctx.waitForEvent('page'),
    session.send('Target.createTarget', { url: 'about:blank', background: true }),
  ]);
  await page.goto('data:text/html,<button onclick="document.title=1">b</button>');
  await page.click('button');
  log('后台页点击后的标题与可见性', {
    title: await page.title(),
    visibility: await page.evaluate(() => globalThis.document.visibilityState),
  });
}

async function exercise(ctx, dir) {
  log('启动后已有页面数', ctx.pages().length);
  log('Chrome 主进程 pid', mainProc(dir).pid);

  await enter('协议后台开页并在其中导航点击');
  await backgroundTab(ctx);

  await enter('newPage');
  const page = await ctx.newPage();

  await enter('goto与点击');
  await page.goto('data:text/html,<button onclick="document.title=1">b</button>');
  await page.click('button');

  await enter('bringToFront');
  await page.bringToFront();
  await enter('结束');
  log('最终页面数', ctx.pages().length);
}

const dir = profileDir(`p3-${variant}`);
const options = VARIANTS[variant](dir);
log('playwright-core / 变体', `${version} / ${variant}`);
log('传给 Playwright 的 args', options.args);
const loop = sampleLoop();
await sleep(600);
step = '启动';
let ctx;
try {
  ctx = await chromium.launchPersistentContext(dir, { ...options, timeout: 20000 });
  await exercise(ctx, dir);
} catch (error) {
  log('出错', String(error.message).split('\n').slice(0, 2).join('\n').slice(0, 300));
} finally {
  sampling = false;
  await loop;
  log('各步骤的前台应用序列', timeline());
  await ctx?.close().catch(() => {});
  log('退出耗时(ms)', await waitGone(dir));
  log('兜底清场', await ensureGone(dir));
}
