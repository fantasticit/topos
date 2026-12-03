/**
 * 标签页登记：每个标签页归属一个会话。
 *
 * 取用一律带会话标识；不属于该会话的标签页与不存在的标签页对外是同一个错误，
 * 不让一个会话探出别的会话有哪些标签页。
 */
import type { DriverPage } from './driver.js';
import { BrowserKernelError } from './errors.js';
import type { RefGeneration } from './refs.js';

export interface Tab {
  readonly id: string;
  readonly sessionId: string;
  readonly page: DriverPage;
  /** 当前有效的编号代次；主框架导航即清空。 */
  refs: RefGeneration | undefined;
  /** 主框架导航次数，用来发现「取快照途中页面跳走了」。 */
  navigations: number;
}

export function createTabRegistry() {
  const tabs = new Map<string, Tab>();
  let serial = 0;

  const remove = (tab: Tab) => {
    if (tabs.get(tab.id) === tab) {
      tabs.delete(tab.id);
    }
  };

  return {
    /** 登记页面并挂上导航与关闭的监听。 */
    add(sessionId: string, page: DriverPage): Tab {
      serial += 1;
      const tab: Tab = { id: `t${serial}`, sessionId, page, refs: undefined, navigations: 0 };
      tabs.set(tab.id, tab);
      page.onMainFrameNavigated(() => {
        tab.refs = undefined;
        tab.navigations += 1;
      });
      page.onClosed(() => remove(tab));
      return tab;
    },
    get(sessionId: string, tabId: string): Tab {
      const tab = tabs.get(tabId);
      if (tab === undefined || tab.sessionId !== sessionId) {
        throw new BrowserKernelError('BROWSER_TAB_NOT_FOUND');
      }
      return tab;
    },
    ofSession(sessionId: string): Tab[] {
      return [...tabs.values()].filter((tab) => tab.sessionId === sessionId);
    },
    byPageId(pageId: string): Tab | undefined {
      return [...tabs.values()].find((tab) => tab.page.id === pageId);
    },
    remove,
    clear() {
      tabs.clear();
    },
  };
}

export type TabRegistry = ReturnType<typeof createTabRegistry>;
