/**
 * 浏览器内核：一个浏览器进程、一份资料目录，标签页按会话隔离。
 *
 * - 启动与关闭见 `browser-lifecycle.ts`。
 * - 同一会话的调用串行排队，不同会话互不阻塞。
 * - 内核不做授权判断，只在导航前与交出内容前问站点闸门（见 `types.ts` 的 `OriginGate`）。
 */
import { createBrowserLifecycle } from './browser-lifecycle.js';
import type { DriverPage } from './driver.js';
import { BrowserKernelError, detailOf } from './errors.js';
import {
  actOnTab,
  admitNavigation,
  navigateTab,
  readTab,
  snapshotTab,
  viewOf,
  waitOnTab,
  type OperationContext,
} from './operations.js';
import { createRefClock } from './refs.js';
import { createSerialQueue } from './serial-queue.js';
import { createTabRegistry, type Tab } from './tab-registry.js';
import type { BrowserKernel, BrowserKernelOptions, TabResult } from './types.js';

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

export function createBrowserKernel(options: BrowserKernelOptions): BrowserKernel {
  const registry = createTabRegistry();
  const queue = createSerialQueue();
  const context = contextOf(options);
  const lifecycle = createBrowserLifecycle({
    launch: options.launch,
    /** 页面打开的新标签页归来源页所属的会话；找不到来源的不登记，对任何会话都不可见。 */
    onPage(page) {
      const opener = page.openerId === undefined ? undefined : registry.byPageId(page.openerId);
      if (opener !== undefined) {
        registry.add(opener.sessionId, page);
      }
    },
    onGone: () => registry.clear(),
  });

  const closePage = async (tab: Tab) => {
    registry.remove(tab);
    await tab.page.close().catch(() => undefined);
  };

  const open = async (sessionId: string, url: string): Promise<TabResult> => {
    const target = await admitNavigation(context, sessionId, undefined, url);
    const browser = await lifecycle.ensure();
    let page: DriverPage;
    try {
      page = await browser.openPage();
    } catch (error) {
      throw new BrowserKernelError('BROWSER_OPEN_FAILED', detailOf(error));
    }
    const tab = registry.add(sessionId, page);
    try {
      await page.goto(target, context.navigationTimeoutMs);
    } catch (error) {
      await closePage(tab);
      throw new BrowserKernelError('BROWSER_NAVIGATION_FAILED', detailOf(error));
    }
    return viewOf(context, tab);
  };

  const show = async (): Promise<void> => {
    const browser = await lifecycle.ensure();
    try {
      await browser.showWindow();
    } catch (error) {
      throw new BrowserKernelError('BROWSER_OPEN_FAILED', detailOf(error));
    }
  };

  /** 排进会话队列，轮到时才取标签页：排队期间标签页可能已被关掉。 */
  const onTab = <T>(sessionId: string, tabId: string, run: (tab: Tab) => Promise<T>) =>
    queue.run(sessionId, async () => run(registry.get(sessionId, tabId)));

  return {
    isRunning: lifecycle.isRunning,
    show,
    open: (sessionId, url) => queue.run(sessionId, () => open(sessionId, url)),
    navigate: (sessionId, tabId, url) =>
      onTab(sessionId, tabId, (tab) => navigateTab(context, tab, url)),
    list: (sessionId) =>
      queue.run(sessionId, async () => {
        const views = [];
        for (const tab of registry.ofSession(sessionId)) {
          views.push((await viewOf(context, tab)).tab);
        }
        return views;
      }),
    closeTab: (sessionId, tabId) => onTab(sessionId, tabId, closePage),
    snapshot: (sessionId, tabId, snapshotOptions) =>
      onTab(sessionId, tabId, (tab) => snapshotTab(context, tab, snapshotOptions)),
    act: (sessionId, tabId, action, actOptions) =>
      onTab(sessionId, tabId, (tab) => actOnTab(context, tab, action, actOptions)),
    read: (sessionId, tabId, readOptions) =>
      onTab(sessionId, tabId, (tab) => readTab(context, tab, readOptions)),
    wait: (sessionId, tabId, condition, waitOptions) =>
      onTab(sessionId, tabId, (tab) => waitOnTab(context, tab, condition, waitOptions)),
    endSession: (sessionId) =>
      queue.run(sessionId, async () => {
        for (const tab of registry.ofSession(sessionId)) {
          await closePage(tab);
        }
      }),
    close: lifecycle.close,
  };
}
