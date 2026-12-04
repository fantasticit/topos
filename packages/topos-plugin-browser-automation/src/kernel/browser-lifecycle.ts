/**
 * 浏览器进程的启动与关闭。
 *
 * - 懒启动：`ensure` 第一次被调用时才启动；并发的首批调用共用同一次启动。
 * - 浏览器自己退出（用户关掉、崩溃）后，下一次 `ensure` 重新启动。
 * - `close` 是终态：之后的 `ensure` 一律失败。否则一个排在关闭之后才轮到的调用会把
 *   浏览器重新拉起来，而这时已经没有人负责关它了。
 * - 启动到一半要求关闭：等它起来再关，同样是为了不留下没人管的浏览器。
 * - `recycle` 是空闲回收用的关闭：不是终态，下一次 `ensure` 等它退完后重新启动。
 */
import type { DriverBrowser, DriverPage, LaunchBrowser } from './driver.js';
import { BrowserKernelError, detailOf } from './errors.js';

export interface LifecycleHooks {
  readonly launch: LaunchBrowser;
  /** 不是内核自己开的页面出现了。 */
  readonly onPage: (page: DriverPage) => void;
  /** 页面上出现了用户输入。 */
  readonly onUserInput: () => void;
  /** 浏览器不在了（主动关闭或自己退出），它的页面全部作废。 */
  readonly onGone: () => void;
}

export function createBrowserLifecycle(hooks: LifecycleHooks) {
  let browser: DriverBrowser | undefined;
  let starting: Promise<DriverBrowser> | undefined;
  let closing: Promise<void> | undefined;
  /** 被回收的那一份浏览器还在退出。 */
  let retiring: Promise<void> | undefined;

  const start = async (): Promise<DriverBrowser> => {
    // 两个浏览器不能同用一份资料目录：等被回收的那一份退完再启动。
    await retiring;
    let launched: DriverBrowser;
    try {
      launched = await hooks.launch();
    } catch (error) {
      throw new BrowserKernelError('BROWSER_LAUNCH_FAILED', detailOf(error));
    }
    launched.onPage(hooks.onPage);
    launched.onUserInput(hooks.onUserInput);
    launched.onClosed(() => {
      // 只处理「当前这一份」自己退出；主动关闭时这里已经换掉了。
      if (browser === launched) {
        browser = undefined;
        hooks.onGone();
      }
    });
    browser = launched;
    return launched;
  };

  const shutdown = async () => {
    await starting?.catch(() => undefined);
    await retiring;
    const current = browser;
    browser = undefined;
    hooks.onGone();
    await current?.close();
  };

  const assertOpen = () => {
    if (closing !== undefined) {
      throw new BrowserKernelError('BROWSER_CLOSED');
    }
  };

  return {
    isRunning: () => browser !== undefined,
    async ensure(): Promise<DriverBrowser> {
      assertOpen();
      if (browser !== undefined) {
        return browser;
      }
      starting ??= start().finally(() => {
        starting = undefined;
      });
      const started = await starting;
      // 启动途中被要求关闭：这份浏览器马上就要关掉，不能再交出去用。
      assertOpen();
      return started;
    },
    /**
     * 空闲回收：正常关闭当前这一份浏览器并等它退出，但不是终态，下一次 `ensure` 重新启动。
     * 没在运行、正在启动或已经关闭时什么都不做。关不干净也不抛：那时下一次启动会如实报失败。
     */
    recycle(): void {
      if (closing !== undefined || browser === undefined) {
        return;
      }
      const current = browser;
      browser = undefined;
      hooks.onGone();
      const exited = current
        .close()
        .catch(() => undefined)
        .finally(() => {
          if (retiring === exited) {
            retiring = undefined;
          }
        });
      retiring = exited;
    },
    close(): Promise<void> {
      closing ??= shutdown();
      return closing;
    },
  };
}
