// 探针 2：剔除自动化标志后 navigator.webdriver 的值，以及顶部是否还有提示条。
//
// 提示条的判据：窗口高度减去页面可视高度。多一条提示条，这个差值就多出一截。
// （本机没给 osascript 辅助功能权限，读不到提示条的文字，所以只用高度差。）
// webdriver 取两次：页面第一段内联脚本执行时的值（写进标题），以及事后再取的值。
// 新开标签页同样取一次，因为事后补救的办法在新标签页上有先后竞争。
import {
  CHROME,
  argsOf,
  ensureGone,
  loadPw,
  log,
  mainProc,
  profileDir,
  sleep,
  startServer,
  waitGone,
} from './common.mjs';
import { candidateOptions } from './launch-options.mjs';

const { chromium, version } = loadPw();
log('playwright-core', version);

const base = { executablePath: CHROME, headless: false, viewport: null };
const noAutomation = { ...base, ignoreDefaultArgs: ['--enable-automation'], chromiumSandbox: true };
const BLINK_OFF = '--disable-blink-features=AutomationControlled';

/** 用调试协议逐页关掉自动化标记；新标签页要等事件到了才能补上。 */
async function overrideByProtocol(ctx) {
  const apply = async (page) => {
    const session = await ctx.newCDPSession(page);
    await session.send('Emulation.setAutomationOverride', { enabled: false });
  };
  ctx.on('page', (page) => apply(page).catch(() => {}));
  await Promise.all(ctx.pages().map(apply));
}

/** 用注入脚本改写取值函数；页面能通过检查这个函数是不是原生的来识破。 */
async function overrideByInitScript(ctx) {
  await ctx.addInitScript(() => {
    Object.defineProperty(Object.getPrototypeOf(globalThis.navigator), 'webdriver', {
      get: () => false,
      configurable: true,
    });
  });
}

const VARIANTS = {
  'A-默认参数': { options: base },
  'B-只去掉enable-automation': {
    options: { ...base, ignoreDefaultArgs: ['--enable-automation'] },
  },
  'C-去掉enable-automation并开沙箱': { options: noAutomation },
  'D-C加AutomationControlled开关': { options: { ...noAutomation, args: [BLINK_OFF] } },
  'E-候选配置': { options: candidateOptions() },
  'F-D再加test-type': { options: { ...noAutomation, args: [BLINK_OFF, '--test-type'] } },
  'G-C加协议覆盖': { options: noAutomation, setup: overrideByProtocol },
  'H-候选配置加协议覆盖': { options: candidateOptions(), setup: overrideByProtocol },
  'I-候选配置加注入脚本': { options: candidateOptions(), setup: overrideByInitScript },
  'J-候选配置加开关和test-type': { options: candidateOptions([BLINK_OFF, '--test-type']) },
};

const readPage = () => ({
  // 这段函数在页面里执行，globalThis 就是页面的 window
  atFirstScript: globalThis.document.title,
  webdriverNow: globalThis.navigator.webdriver,
  userAgent: globalThis.navigator.userAgent,
  hasChromeObject: typeof globalThis.chrome === 'object',
  plugins: globalThis.navigator.plugins.length,
  browserChromeHeight: globalThis.outerHeight - globalThis.innerHeight,
});

async function probePage(ctx, url) {
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(url);
  await sleep(1500); // 提示条是浏览器界面动画滑入的，页面里没有可等的事件
  const main = await page.evaluate(readPage);
  const [popup] = await Promise.all([ctx.waitForEvent('page'), page.click('#pop')]);
  await popup.waitForLoadState();
  const pop = await popup.evaluate(readPage);
  return { main, popup: { atFirstScript: pop.atFirstScript, webdriverNow: pop.webdriverNow } };
}

async function runVariant(name, variant, url) {
  const dir = profileDir(`p2-${name.slice(0, 1)}`);
  const ctx = await chromium.launchPersistentContext(dir, variant.options);
  try {
    const main = mainProc(dir);
    if (variant.setup) {
      await variant.setup(ctx);
    }
    const result = await probePage(ctx, url);
    const args = argsOf(main.command).filter((a) => !a.startsWith('--user-data-dir'));
    log(`${name} 页面内取值`, result);
    log(`${name} 启动参数`, args);
    return result;
  } finally {
    await ctx.close();
    await waitGone(dir);
    log(`${name} 兜底清场`, await ensureGone(dir));
  }
}

const html = (name) =>
  `<script>document.title = 'wd=' + navigator.webdriver</script><h1>${name}</h1>` +
  `<a id="pop" href="/pop" target="_blank">open</a>`;
const server = await startServer({ '/': html('main'), '/pop': html('pop') });
const only = process.env.ONLY;
const summary = {};
try {
  for (const [name, variant] of Object.entries(VARIANTS)) {
    if (!only || only.includes(name.slice(0, 1))) {
      const r = await runVariant(name, variant, server.a);
      summary[name] = {
        mainAtFirstScript: r.main.atFirstScript,
        mainNow: r.main.webdriverNow,
        popupAtFirstScript: r.popup.atFirstScript,
        popupNow: r.popup.webdriverNow,
        browserChromeHeight: r.main.browserChromeHeight,
      };
    }
  }
} finally {
  await server.close();
}
log('汇总', summary);
