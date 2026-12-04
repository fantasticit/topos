// 探针 9：把后台开出的标签页带到前台（P3 接管动作的前置，方案 research/p3-plan.md §3.4）。
//
// 用产品的启动参数（静默启动、不开窗口）起浏览器，照产品的做法用浏览器级协议后台开两个
// 标签页 A、B，然后用一种做法把 A 带到前台。全程采样前台应用，并记下每一步里 A、B 的
// 可见性、是否有焦点、所在窗口及其状态。
// 用法：VARIANT=<bring|activate> node p9-reveal.mjs
//   bring    : Playwright 的 page.bringToFront()（页面级协议 Page.bringToFront）
//   activate : 浏览器级协议 Target.activateTarget({ targetId })
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

import {
  FRONT_COMMAND,
  SPIKE_ROOT,
  ensureGone,
  loadPw,
  log,
  mainProc,
  parseFront,
  profileDir,
  sh,
  sleep,
  startServer,
  waitGone,
} from './common.mjs';
import { explicitOptions } from './launch-options.mjs';

const run = promisify(execFile);
const { chromium, version } = loadPw();
// 与产品 `src/kernel/launch-args.ts` 相同的追加参数。
const PRODUCT_EXTRA = ['--restore-last-session', '--silent-launch', '--profile-directory=Default'];
const variant = process.env.VARIANT || 'bring';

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
  await sleep(1200);
  step = name;
}

async function backgroundTab(ctx, control, url) {
  const [page, created] = await Promise.all([
    ctx.waitForEvent('page'),
    control.send('Target.createTarget', { url: 'about:blank', background: true }),
  ]);
  await page.goto(url);
  return { page, targetId: created.targetId };
}

async function stateOf(control, tab) {
  const facts = await tab.page.evaluate(() => ({
    visibility: globalThis.document.visibilityState,
    hasFocus: globalThis.document.hasFocus(),
  }));
  const win = await control
    .send('Browser.getWindowForTarget', { targetId: tab.targetId })
    .catch((error) => ({ error: String(error.message).slice(0, 120) }));
  return {
    ...facts,
    windowId: win.windowId,
    windowState: win.bounds?.windowState,
    error: win.error,
  };
}

/**
 * 页面里的可见性与焦点不可作判据：驱动库给每个页面开了焦点仿真，它同时让页面一直报「可见、
 * 有焦点」（两次实跑 A、B 在任何时刻都是 visible / true）。哪个标签页真的在前，只能看屏幕：
 * 每一步截一张全屏（`screencapture`，需终端有屏幕录制权限），A 页整页红底、B 页整页蓝底。
 */
function shoot(name) {
  const file = path.join(SPIKE_ROOT, `p9-${variant}-${name}.png`);
  sh('screencapture', ['-x', '-t', 'png', file]);
  log(`截屏 ${name}`, file);
}

async function report(title, control, a, b) {
  log(title, { A: await stateOf(control, a), B: await stateOf(control, b) });
}

async function reveal(control, tab) {
  if (variant === 'activate') {
    await control.send('Target.activateTarget', { targetId: tab.targetId });
  } else {
    await tab.page.bringToFront();
  }
}

async function exercise(ctx, dir, server) {
  log('启动后已有页面数', ctx.pages().length);
  log('Chrome 主进程 pid', mainProc(dir).pid);
  const control = await ctx.browser().newBrowserCDPSession();

  await enter('后台开 A、B');
  const a = await backgroundTab(ctx, control, `${server.a}/a`);
  const b = await backgroundTab(ctx, control, `${server.a}/b`);
  await report('后台开页之后', control, a, b);
  shoot('0-background');

  await enter('带 A 到前台');
  await reveal(control, a);
  await sleep(800);
  await report('第一次带到前台之后', control, a, b);
  shoot('1-reveal-a');

  await enter('切走（打开访达）');
  sh('open', ['-a', 'Finder']);
  await sleep(800);

  await enter('再带 A 到前台');
  await reveal(control, a);
  await sleep(800);
  await report('第二次带到前台之后', control, a, b);
  shoot('2-reveal-a-again');

  await enter('带 B 到前台');
  await reveal(control, b);
  await sleep(800);
  await report('带 B 之后', control, a, b);
  shoot('3-reveal-b');

  await enter('结束');
  log('最终页面数', ctx.pages().length);
}

const server = await startServer({
  '/a': '<title>A</title><body style="background:#d00;font:96px sans-serif">TAB A</body>',
  '/b': '<title>B</title><body style="background:#00d;font:96px sans-serif">TAB B</body>',
});
const dir = profileDir(`p9-${variant}`);
const options = explicitOptions(dir, PRODUCT_EXTRA);
log('playwright-core / 变体', `${version} / ${variant}`);
const loop = sampleLoop();
await sleep(600);
step = '启动';
let ctx;
try {
  ctx = await chromium.launchPersistentContext(dir, { ...options, timeout: 20000 });
  await exercise(ctx, dir, server);
} catch (error) {
  log('出错', String(error.message).split('\n').slice(0, 2).join('\n').slice(0, 300));
} finally {
  sampling = false;
  await loop;
  log('各步骤的前台应用序列', timeline());
  await ctx?.close().catch(() => {});
  log('退出耗时(ms)', await waitGone(dir));
  log('兜底清场', await ensureGone(dir));
  await server.close();
}
