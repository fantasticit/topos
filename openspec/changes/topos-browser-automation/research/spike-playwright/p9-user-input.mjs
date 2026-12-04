// 探针 9：能否在页面里记下「用户的真实输入」的时间，供空闲回收判断用户是否还在用浏览器。
//
// 做法与产品代码一致：上下文级暴露一个回调（exposeBinding），初始化脚本在每份文档里挂
// 捕获阶段的键盘、指针、滚轮监听，只认可信事件（isTrusted），每份文档每秒至多回报一次，
// 回调里不带任何输入内容。宿主收到回报时按自己的时钟记时间。
//
// 要回答的问题：
// 1. 驱动库自己的动作（点击、填字、按键、悬停、滚轮）产生的事件是不是可信事件——是的话
//    isTrusted 分不出驱动与用户，只能靠「最后一次调用结束之后」这个时间判据。
// 2. 驱动库动作引起的回报，最晚比动作返回晚多久到达宿主（决定时间判据会不会把驱动的输入
//    误算成用户的、误算的代价多大）。
// 3. 页面脚本自己派发的合成事件会不会被算上（不该算）。
// 4. 后台开的标签页、跨站导航之后、跨站内嵌框架里、页面弹出的新标签页里，回报是否仍然有效。
//
// 用法：SPIKE_ROOT=<临时目录> PW=repo PW_REPO_DIR=<仓库>/node_modules/.pnpm/playwright-core@1.65.2/node_modules/playwright-core node p9-user-input.mjs
import { ensureGone, loadPw, log, profileDir, sleep, startServer } from './common.mjs';
import { explicitOptions } from './launch-options.mjs';

const { chromium, version } = loadPw();
log('playwright-core', version);

const BINDING = '__userInputSeen';
const THROTTLE_MS = 1000;

/** 在页面里执行：与产品代码 `playwright-driver.ts` 的 `watchUserInput` 相同。 */
function watchUserInput({ binding, throttleMs }) {
  let last = -Infinity;
  const report = (event) => {
    if (!event.isTrusted) {
      return;
    }
    const now = performance.now();
    if (now - last < throttleMs) {
      return;
    }
    last = now;
    const notify = globalThis[binding];
    if (typeof notify === 'function') {
      notify().catch(() => undefined);
    }
  };
  for (const type of ['keydown', 'pointerdown', 'wheel']) {
    globalThis.addEventListener(type, report, { capture: true, passive: true });
  }
}

/** 只在探针里：数这份文档收到的可信指针移动，说明为什么不把它算作用户输入。 */
function countPointerMoves() {
  globalThis.__probePointerMoves = 0;
  globalThis.addEventListener(
    'pointermove',
    (event) => {
      if (event.isTrusted) {
        globalThis.__probePointerMoves += 1;
      }
    },
    { capture: true, passive: true },
  );
}

const server = await startServer({
  '/': (req, url) => ({
    body: `<title>home</title>
<input id="field" aria-label="Name"><button id="btn" onclick="document.title='clicked'">Go</button>
<div style="height:3000px">tall</div>
<button id="synthetic" onclick="">noop</button>
<a id="popup" href="${url.searchParams.get('popup') ?? '/'}" target="_blank">Popup</a>
<iframe id="frame" src="${url.searchParams.get('frame') ?? 'about:blank'}" style="width:400px;height:120px"></iframe>`,
  }),
  '/inner': '<title>inner</title><button id="inner">Inner</button>',
});

const dir = profileDir('p9-user-input');
const arrivals = [];
const ctx = await chromium.launchPersistentContext(
  dir,
  explicitOptions(dir, ['--silent-launch', '--profile-directory=Default']),
);
try {
  await ctx.exposeBinding(BINDING, (source) => {
    arrivals.push({ at: Date.now(), page: source.page.url(), frame: source.frame.url() });
  });
  await ctx.addInitScript(watchUserInput, { binding: BINDING, throttleMs: THROTTLE_MS });
  await ctx.addInitScript(countPointerMoves);

  // 与产品一样走浏览器级协议在后台开页。
  const control = await ctx.browser().newBrowserCDPSession();
  const arrived = new Promise((resolve) => ctx.once('page', resolve));
  await control.send('Target.createTarget', { url: 'about:blank', background: true });
  const page = await arrived;
  const homeUrl = `${server.a}/?frame=${encodeURIComponent(`${server.b}/inner`)}&popup=${encodeURIComponent(`${server.b}/`)}`;
  await page.goto(homeUrl);

  /** 做一次驱动库动作，返回这一次动作引起的回报相对动作返回时刻的到达时差。 */
  const measure = async (name, action) => {
    await sleep(THROTTLE_MS + 200); // 让各文档的节流窗口过去
    const from = arrivals.length;
    const started = Date.now();
    await action();
    const ended = Date.now();
    await sleep(500); // 收集迟到的回报
    const mine = arrivals.slice(from);
    return {
      name,
      actionMs: ended - started,
      reports: mine.length,
      lagAfterReturnMs: mine.map((one) => one.at - ended),
    };
  };

  const rows = [];
  rows.push(await measure('click', () => page.locator('#btn').click()));
  rows.push(await measure('fill', () => page.locator('#field').fill('abc')));
  rows.push(await measure('press', () => page.locator('#field').press('Enter')));
  rows.push(await measure('hover', () => page.locator('#btn').hover()));
  rows.push(await measure('mouse.wheel', () => page.mouse.wheel(0, 200)));
  rows.push(await measure('keyboard.type', () => page.keyboard.type('xy')));
  rows.push(await measure('mouse.move（指针移动不算）', () => page.mouse.move(40, 40)));
  rows.push(
    await measure('页面脚本派发的合成事件', () =>
      page.evaluate(() => {
        const g = globalThis;
        g.document.dispatchEvent(new g.KeyboardEvent('keydown', { key: 'a' }));
        g.document.getElementById('btn').dispatchEvent(new g.PointerEvent('pointerdown'));
        g.dispatchEvent(new g.WheelEvent('wheel', { deltaY: 10 }));
      }),
    ),
  );
  rows.push(
    await measure('page.evaluate 里 scrollBy（不是输入）', () =>
      page.evaluate(() => globalThis.scrollBy(0, 300)),
    ),
  );
  rows.push(await measure('ariaSnapshot（不是输入）', () => page.ariaSnapshot({ mode: 'ai' })));
  log('驱动库动作与合成事件（lagAfterReturnMs 为负表示回报先于动作返回到达）', rows);

  // 跨站内嵌框架里的输入。
  const frame = page.frames().find((one) => one.url().startsWith(server.b));
  const inFrame = await measure('跨站框架里点击', () => frame.locator('#inner').click());
  log('跨站框架', {
    ...inFrame,
    frames: arrivals.slice(arrivals.length - inFrame.reports).map((one) => one.frame),
  });

  // 跨站导航之后。
  await page.goto(`${server.b}/`);
  const afterNav = await measure('跨站导航之后点击', () => page.locator('#btn').click());
  log('跨站导航之后', {
    ...afterNav,
    pages: arrivals.slice(arrivals.length - afterNav.reports).map((one) => one.page),
  });

  // 页面弹出的新标签页。
  await page.goto(homeUrl);
  const popupArrived = ctx.waitForEvent('page');
  await page.locator('#popup').click();
  const popup = await popupArrived;
  await popup.waitForLoadState('domcontentloaded');
  log(
    '弹出的新标签页里回调的类型',
    await popup.evaluate((name) => typeof globalThis[name], BINDING),
  );
  // 没有任何人动鼠标，也没有驱动库动作：这段时间里文档收到的可信指针移动与回报。
  const quietFrom = arrivals.length;
  await sleep(3000);
  log('弹出后静置 3 秒', {
    reports: arrivals.length - quietFrom,
    trustedPointerMovesSinceLoad: await popup.evaluate(() => globalThis.__probePointerMoves),
  });
  const inPopup = await measure('弹出的新标签页里点击', () => popup.locator('#btn').click());
  log('弹出的新标签页', {
    ...inPopup,
    pages: arrivals.slice(arrivals.length - inPopup.reports).map((one) => one.page),
  });

  // 页面是否看得到回调（不是隐藏手段，只是如实记录）。
  log('页面里回调的类型', await page.evaluate((name) => typeof globalThis[name], BINDING));
  log('navigator.webdriver', await page.evaluate(() => globalThis.navigator.webdriver));
} finally {
  await ctx.close().catch(() => undefined);
  await server.close();
  log('兜底清场', await ensureGone(dir));
}
