/**
 * 浏览器内核：一个浏览器进程、一份资料目录，标签页按会话隔离。
 *
 * - 启动与关闭见 `browser-lifecycle.ts`。
 * - 同一会话的调用串行排队，不同会话互不阻塞。
 * - 带取消信号的调用在信号中止时立刻以 `BROWSER_CANCELLED` 结算（见 `serial-queue.ts`）。
 * - 没有在途调用、页面上也没有用户输入满 `IDLE_RECYCLE_MS` 就关掉浏览器，下一次调用重新启动
 *   （见 `idle-recycle.ts`）。
 * - 内核不做授权判断，只在导航前与交出内容前问站点闸门（见 `types.ts` 的 `OriginGate`）。
 */
import { createBrowserLifecycle } from './browser-lifecycle.js';
import { mergeCookies } from './cookie-merge.js';
import type { DriverBrowser, DriverPage } from './driver.js';
import { BrowserKernelError, detailOf, throwIfCancelled } from './errors.js';
import { createIdleRecycle, IDLE_RECYCLE_MS, SYSTEM_TIMERS } from './idle-recycle.js';
import {
  actOnTab,
  admitNavigation,
  navigateTab,
  readTab,
  screenshotTab,
  snapshotTab,
  viewOf,
  waitOnTab,
  type OperationContext,
} from './operations.js';
import { createRefClock } from './refs.js';
import { createSerialQueue } from './serial-queue.js';
import { createTabRegistry, type Tab, type TabRegistry } from './tab-registry.js';
import type { BrowserKernel, BrowserKernelOptions, TabFrame, TabResult, TabView } from './types.js';

const DEFAULTS = {
  actionTimeoutMs: 5_000,
  navigationTimeoutMs: 30_000,
  settleTimeoutMs: 3_000,
  pollMs: 100,
};

function contextOf(options: BrowserKernelOptions): OperationContext {
  return {
    gate: options.gate ?? (() => true),
    clock: createRefClock(),
    actionTimeoutMs: options.actionTimeoutMs ?? DEFAULTS.actionTimeoutMs,
    navigationTimeoutMs: options.navigationTimeoutMs ?? DEFAULTS.navigationTimeoutMs,
    settleTimeoutMs: options.settleTimeoutMs ?? DEFAULTS.settleTimeoutMs,
    pollMs: options.pollMs ?? DEFAULTS.pollMs,
  };
}

async function tabViews(context: OperationContext, tabs: readonly Tab[]): Promise<TabView[]> {
  const views = [];
  for (const tab of tabs) {
    views.push((await viewOf(context, tab)).tab);
  }
  return views;
}

/** 把该会话的标签页交给用户；登记里没有（含浏览器没在运行）即标签页不存在。 */
async function revealTab(registry: TabRegistry, sessionId: string, tabId: string): Promise<void> {
  const tab = registry.get(sessionId, tabId);
  try {
    await tab.page.bringToFront();
  } catch (error) {
    throw new BrowserKernelError('BROWSER_OPEN_FAILED', detailOf(error));
  }
}

/** 实时画面的一帧；登记里没有（含浏览器没在运行）即标签页不存在。 */
async function peekTab(
  registry: TabRegistry,
  sessionId: string,
  tabId: string,
  timeoutMs: number,
): Promise<TabFrame> {
  const tab = registry.get(sessionId, tabId);
  try {
    return { url: tab.page.url(), image: await tab.page.screenshot(timeoutMs) };
  } catch (error) {
    throw new BrowserKernelError('BROWSER_ACTION_FAILED', detailOf(error));
  }
}

/** 把浏览器交给用户：没启动就启动，然后在前台开一个新标签页。 */
async function showBrowser(ensure: () => Promise<DriverBrowser>): Promise<void> {
  const browser = await ensure();
  try {
    await browser.showWindow();
  } catch (error) {
    throw new BrowserKernelError('BROWSER_OPEN_FAILED', detailOf(error));
  }
}

/** 标签页登记、浏览器进程与空闲回收：三样连在一起，页面出现时分归属，浏览器不在了全部作废。 */
function createBrowserState(options: BrowserKernelOptions) {
  const registry = createTabRegistry();
  /** 没有归属的页面：用户自己在这个窗口里开的。有它们在就不回收浏览器。 */
  const unowned = new Set<DriverPage>();
  const lifecycle = createBrowserLifecycle({
    launch: options.launch,
    /** 页面打开的新标签页归来源页所属的会话；找不到来源的不登记，对任何会话都不可见。 */
    onPage(page) {
      const opener = page.openerId === undefined ? undefined : registry.byPageId(page.openerId);
      if (opener !== undefined) {
        registry.add(opener.sessionId, page);
        return;
      }
      unowned.add(page);
      page.onClosed(() => unowned.delete(page));
    },
    onUserInput: () => idle.userInput(),
    onGone() {
      registry.clear();
      unowned.clear();
    },
  });
  const idle = createIdleRecycle({
    idleMs: IDLE_RECYCLE_MS,
    timers: options.timers ?? SYSTEM_TIMERS,
    isRunning: lifecycle.isRunning,
    held: () => unowned.size > 0,
    recycle: lifecycle.recycle,
  });
  return { registry, lifecycle, idle };
}

export function createBrowserKernel(options: BrowserKernelOptions): BrowserKernel {
  const { registry, lifecycle, idle } = createBrowserState(options);
  const serial = createSerialQueue();
  const context = contextOf(options);
  /** 排进会话队列；轮到并真正在跑的那一段记为在途，期间不做空闲回收。 */
  const queue = {
    run: <T>(sessionId: string, task: () => Promise<T>, signal?: AbortSignal) =>
      serial.run(sessionId, () => idle.track(task), signal),
  };

  const closePage = async (tab: Tab) => {
    registry.remove(tab);
    await tab.page.close().catch(() => undefined);
  };

  /**
   * `open` 途中被取消：调用方已经按取消结算，拿不到这个标签页的标识；留着它就成了没人知道的
   * 标签页，所以先关掉再结算。
   */
  const closeIfCancelled = async (tab: Tab, signal: AbortSignal | undefined) => {
    if (signal?.aborted === true) {
      await closePage(tab);
    }
    throwIfCancelled(signal);
  };

  const open = async (
    sessionId: string,
    url: string,
    signal: AbortSignal | undefined,
  ): Promise<TabResult> => {
    const target = await admitNavigation(context, sessionId, undefined, url);
    throwIfCancelled(signal);
    const browser = await lifecycle.ensure();
    // 启动可能要好几秒，期间被取消就不再开页。
    throwIfCancelled(signal);
    let page: DriverPage;
    try {
      page = await browser.openPage();
    } catch (error) {
      throw new BrowserKernelError('BROWSER_OPEN_FAILED', detailOf(error));
    }
    const tab = registry.add(sessionId, page);
    await closeIfCancelled(tab, signal);
    try {
      await page.goto(target, context.navigationTimeoutMs);
    } catch (error) {
      await closePage(tab);
      throw new BrowserKernelError('BROWSER_NAVIGATION_FAILED', detailOf(error));
    }
    await closeIfCancelled(tab, signal);
    return viewOf(context, tab);
  };

  /**
   * 排进会话队列，轮到时才取标签页：排队期间标签页可能已被关掉。`run` 拿到的操作上下文
   * 带着这一次调用的取消信号。
   */
  const onTab = <T>(
    sessionId: string,
    tabId: string,
    signal: AbortSignal | undefined,
    run: (tab: Tab, scoped: OperationContext) => Promise<T>,
  ) =>
    queue.run(
      sessionId,
      async () => run(registry.get(sessionId, tabId), { ...context, signal }),
      signal,
    );

  return {
    isRunning: lifecycle.isRunning,
    // 交给用户也算一次使用：结束后空闲时限重新起算。
    show: () => idle.track(() => showBrowser(lifecycle.ensure)),
    // 不进会话队列：接管时会话里可能正有调用在途，用户点按钮不该等它。
    reveal: (sessionId, tabId) => idle.track(() => revealTab(registry, sessionId, tabId)),
    hold: (work) => idle.track(work),
    open: (sessionId, url, signal) =>
      queue.run(sessionId, () => open(sessionId, url, signal), signal),
    navigate: (sessionId, tabId, url, signal) =>
      onTab(sessionId, tabId, signal, (tab, scoped) => navigateTab(scoped, tab, url)),
    list: (sessionId, signal) =>
      queue.run(sessionId, () => tabViews(context, registry.ofSession(sessionId)), signal),
    closeTab: (sessionId, tabId, signal) => onTab(sessionId, tabId, signal, closePage),
    snapshot: (sessionId, tabId, snapshotOptions, signal) =>
      onTab(sessionId, tabId, signal, (tab, scoped) => snapshotTab(scoped, tab, snapshotOptions)),
    act: (sessionId, tabId, action, actOptions, signal) =>
      onTab(sessionId, tabId, signal, (tab, scoped) => actOnTab(scoped, tab, action, actOptions)),
    read: (sessionId, tabId, readOptions, signal) =>
      onTab(sessionId, tabId, signal, (tab, scoped) => readTab(scoped, tab, readOptions)),
    wait: (sessionId, tabId, condition, waitOptions, signal) =>
      onTab(sessionId, tabId, signal, (tab, scoped) =>
        waitOnTab(scoped, tab, condition, waitOptions),
      ),
    screenshot: (sessionId, tabId, signal) =>
      onTab(sessionId, tabId, signal, (tab, scoped) => screenshotTab(scoped, tab)),
    // 不进会话队列、不经 `idle.track`：看画面不是使用，不该让浏览器常驻。
    peek: (sessionId, tabId) => peekTab(registry, sessionId, tabId, context.actionTimeoutMs),
    endSession: (sessionId) =>
      queue.run(sessionId, async () => {
        for (const tab of registry.ofSession(sessionId)) {
          await closePage(tab);
        }
      }),
    // 记为在途：期间不做空闲回收；结束后空闲时限重新起算，静默启动的浏览器到点照常回收。
    importCookies: (cookies) =>
      idle.track(async () => mergeCookies(await lifecycle.ensure(), cookies)),
    // 记为在途：期间不做空闲回收；结束时浏览器已不在运行，不再挂定时器。
    clearData: () => idle.track(() => lifecycle.clear(options.wipeProfile ?? (async () => {}))),
    close() {
      idle.dispose();
      return lifecycle.close();
    },
  };
}
