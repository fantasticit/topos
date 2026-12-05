// 探针 6：新标签页、新窗口能否被发现并纳入管理；跨站 iframe 里的元素能否进快照并被操作。
// 主页面用 127.0.0.1，iframe 用 localhost，两者跨站，Chrome 会把 iframe 放进独立渲染进程。
import { ensureGone, loadPw, log, profileDir, startServer, waitGone } from './common.mjs';
import { explicitOptions } from './launch-options.mjs';

const { chromium, version } = loadPw();
log('playwright-core', version);

const refOf = (snapshot, ...keywords) =>
  snapshot
    .split('\n')
    .find((l) => keywords.every((k) => l.includes(k)))
    ?.match(/\[ref=([a-z0-9]+)\]/)?.[1];

const byRef = (page, ref) =>
  typeof page.getByRef === 'function' ? page.getByRef(ref) : page.locator(`aria-ref=${ref}`);

async function iframeDemo(page, ctx) {
  const snapshot = await page.ariaSnapshot({ mode: 'ai' });
  log('主页面快照（含 iframe 内容）', snapshot);

  const session = await ctx.browser().newBrowserCDPSession();
  const { targetInfos } = await session.send('Target.getTargets');
  log(
    '浏览器里的目标（iframe 独立成目标说明它在另一个渲染进程）',
    targetInfos.map((t) => `${t.type} ${t.url}`),
  );

  const buttonRef = refOf(snapshot, 'button', 'inner button');
  const inputRef = refOf(snapshot, 'textbox', 'inner field');
  log('iframe 内节点编号', { buttonRef, inputRef });
  await byRef(page, buttonRef).click();
  await byRef(page, inputRef).fill('typed in iframe');
  const frame = page.frames().find((f) => f.url().includes('/frame'));
  log('操作后 iframe 内的状态', {
    frameUrl: frame.url(),
    clicked: await frame.evaluate(() => globalThis.document.title),
    inputValue: await frame.locator('input').inputValue(),
  });
}

async function newTabDemo(page, ctx) {
  const opened = [];
  ctx.on('page', (p) => opened.push(p));

  const snapshot = await page.ariaSnapshot({ mode: 'ai' });
  const [tab] = await Promise.all([
    ctx.waitForEvent('page'),
    byRef(page, refOf(snapshot, 'link', 'blank link')).click(),
  ]);
  await tab.waitForLoadState();

  const [win] = await Promise.all([
    ctx.waitForEvent('page'),
    byRef(page, refOf(snapshot, 'button', 'open window')).click(),
  ]);
  await win.waitForLoadState();

  const [noopener] = await Promise.all([
    ctx.waitForEvent('page'),
    byRef(page, refOf(snapshot, 'link', 'noopener link')).click(),
  ]);
  await noopener.waitForLoadState();

  log('context 的 page 事件次数', opened.length);
  log(
    'ctx.pages() 里的全部页面',
    ctx.pages().map((p) => p.url()),
  );
  log('各新页面的来源页（opener）', {
    targetBlank: (await tab.opener())?.url() ?? null,
    windowOpen: (await win.opener())?.url() ?? null,
    noopener: (await noopener.opener())?.url() ?? null,
  });

  const tabSnapshot = await tab.ariaSnapshot({ mode: 'ai' });
  await byRef(tab, refOf(tabSnapshot, 'textbox')).fill('typed in new tab');
  log('新标签页快照', tabSnapshot);
  log('新标签页里按编号填字后的值', await tab.locator('input').inputValue());
}

const dir = profileDir('p6');
const server = await startServer({
  '/': (req, url) => ({
    body: `<title>main</title><h1>main</h1>
<a href="/pop" target="_blank">blank link</a>
<a href="/pop?noopener" target="_blank" rel="noopener">noopener link</a>
<button onclick="window.open('/pop?window', '_blank', 'width=420,height=320')">open window</button>
<iframe src="http://localhost:${url.port || req.socket.localPort}/frame" title="cross site frame"></iframe>`,
  }),
  '/frame': `<title>frame</title><button onclick="document.title='clicked'">inner button</button>
<input aria-label="inner field">`,
  '/pop': '<title>pop</title><h1>pop</h1><input aria-label="pop field">',
});
const ctx = await chromium.launchPersistentContext(dir, explicitOptions(dir));
try {
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(server.a);
  await page.frameLocator('iframe').locator('button').waitFor();
  await iframeDemo(page, ctx);
  await newTabDemo(page, ctx);
} finally {
  await ctx.close();
  await server.close();
  log('退出耗时(ms)', await waitGone(dir));
  log('兜底清场', await ensureGone(dir));
}
