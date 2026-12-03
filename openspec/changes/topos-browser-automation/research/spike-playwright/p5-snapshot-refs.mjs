// 探针 5：带元素编号的可访问性树快照，以及按编号点击、填字。
// 第一部分用公开页面（维基百科首页）走 Playwright 自带的接口；
// 第二部分用本机静态页证明：只靠调试协议的 Accessibility 域也能拿到树并映射回可点击的元素。
import { ensureGone, loadPw, log, profileDir, startServer, waitGone } from './common.mjs';
import { explicitOptions } from './launch-options.mjs';

const { chromium, version } = loadPw();
log('playwright-core', version);

const PUBLIC_URL = process.env.PUBLIC_URL || 'https://www.wikipedia.org/';

/** 在快照文本里找第一行同时含关键字的节点，取出它的编号。 */
function findRef(snapshot, ...keywords) {
  const line = snapshot.split('\n').find((l) => keywords.every((k) => l.includes(k)));
  return { line: line?.trim(), ref: line?.match(/\[ref=([a-z0-9]+)\]/)?.[1] };
}

/** 两种按编号定位的写法都试，记录各自能不能用。 */
async function tryLocate(page, ref) {
  const result = { hasGetByRef: typeof page.getByRef === 'function' };
  result.ariaRefSelectorCount = await page
    .locator(`aria-ref=${ref}`)
    .count()
    .catch((error) => `报错：${String(error.message).split('\n')[0]}`);
  if (result.hasGetByRef) {
    result.getByRefCount = await page.getByRef(ref).count();
  }
  return result;
}

const byRef = (page, ref) =>
  typeof page.getByRef === 'function' ? page.getByRef(ref) : page.locator(`aria-ref=${ref}`);

async function publicPageDemo(ctx) {
  const page = await ctx.newPage();
  await page.goto(PUBLIC_URL);
  const t0 = Date.now();
  const snapshot = await page.ariaSnapshot({ mode: 'ai' });
  log('公开页面快照', {
    url: page.url(),
    ms: Date.now() - t0,
    chars: snapshot.length,
    refCount: (snapshot.match(/\[ref=/g) || []).length,
  });
  log('快照前 25 行', snapshot.split('\n').slice(0, 25).join('\n'));

  const input = findRef(snapshot, 'searchbox');
  log('输入框节点', input);
  log('按编号定位的两种写法', await tryLocate(page, input.ref));
  await byRef(page, input.ref).fill('Playwright');
  log('按编号填字后输入框的值', await page.locator('#searchInput').inputValue());

  const link = findRef(snapshot, 'link', 'English');
  log('链接节点', link);
  await byRef(page, link.ref).click();
  await page.waitForURL((url) => url.hostname.startsWith('en.'));
  log('按编号点击链接后的地址', page.url());

  const stale = await byRef(page, input.ref)
    .fill('x', { timeout: 3000 })
    .then(() => '旧编号仍然生效')
    .catch((error) => `旧编号失效：${String(error.message).split('\n')[0]}`);
  log('页面换了以后继续用旧编号', stale);

  const second = await page.ariaSnapshot({ mode: 'ai' });
  const search = findRef(second, 'searchbox');
  log('新页面重新快照后的输入框节点', search);
  await byRef(page, search.ref).fill('Chromium');
  log('新页面按编号填字后的值', await byRef(page, search.ref).inputValue());
  await page.close();
}

const LOCAL_HTML = `<title>local</title>
<a href="/next">go next</a>
<input aria-label="name field">
<button onclick="document.title='clicked'">press me</button>`;

/** 不用 Playwright 的快照，只用调试协议：取树、自己编号、把编号映射回元素并操作。 */
async function protocolOnlyDemo(ctx, origin) {
  const page = await ctx.newPage();
  await page.goto(`${origin}/local`);
  const session = await ctx.newCDPSession(page);
  await session.send('Accessibility.enable');
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  const interesting = nodes.filter((n) => !n.ignored && n.backendDOMNodeId && n.role?.value);
  const numbered = interesting
    .filter((n) => ['link', 'textbox', 'button'].includes(n.role.value))
    .map((n, i) => ({
      ref: `n${i + 1}`,
      role: n.role.value,
      name: n.name?.value,
      backendDOMNodeId: n.backendDOMNodeId,
    }));
  log('协议取到的树', { totalNodes: nodes.length, nonIgnored: interesting.length });
  log('自己编号的可操作节点', numbered);

  // 填字：编号 -> backendDOMNodeId -> DOM.focus，再用键盘输入
  const textbox = numbered.find((n) => n.role === 'textbox');
  await session.send('DOM.focus', { backendNodeId: textbox.backendDOMNodeId });
  await page.keyboard.type('typed via protocol');
  log('协议填字后输入框的值', await page.locator('input').inputValue());

  // 点击：编号 -> backendDOMNodeId -> 盒模型中心点 -> 鼠标事件
  const link = numbered.find((n) => n.role === 'link');
  const { model } = await session.send('DOM.getBoxModel', {
    backendNodeId: link.backendDOMNodeId,
  });
  const [x1, y1, , , x3, y3] = model.content;
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
  await page.waitForURL('**/next');
  log('协议点击链接后的地址', page.url());
  await page.close();
}

const dir = profileDir('p5');
const server = await startServer({ '/local': LOCAL_HTML, '/next': '<title>next</title>next' });
const ctx = await chromium.launchPersistentContext(dir, explicitOptions(dir));
try {
  await publicPageDemo(ctx);
  await protocolOnlyDemo(ctx, server.a);
} finally {
  await ctx.close();
  await server.close();
  log('退出耗时(ms)', await waitGone(dir));
  log('兜底清场', await ensureGone(dir));
}
