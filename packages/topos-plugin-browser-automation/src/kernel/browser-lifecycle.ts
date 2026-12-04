/**
 * 浏览器进程的启动与关闭。
 *
 * - 懒启动：`ensure` 第一次被调用时才启动；并发的首批调用共用同一次启动。
 * - 浏览器自己退出（用户关掉、崩溃）后，下一次 `ensure` 重新启动。
 * - `close` 是终态：之后的 `ensure` 一律失败。否则一个排在关闭之后才轮到的调用会把
 *   浏览器重新拉起来，而这时已经没有人负责关它了。
 * - 启动到一半要求关闭：等它起来再关，同样是为了不留下没人管的浏览器。
 * - `recycle` 是空闲回收用的关闭：不是终态，下一次 `ensure` 等它退完后重新启动。
 * - `clear` 是清除浏览数据用的关闭：关掉、等退出、清空资料，同样不是终态；期间到来的
 *   `ensure` 排在它后面。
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

/** 生命周期的可变状态。 */
interface LifecycleState {
  browser: DriverBrowser | undefined;
  starting: Promise<DriverBrowser> | undefined;
  closing: Promise<void> | undefined;
  /** 上一份浏览器还在收场（被回收的在退出，或清除还没做完）；下一次启动排在它后面。 */
  retiring: Promise<void> | undefined;
  /** 正在启动的那一份一起来就要被清除关掉，不能交出去用。 */
  discarding: boolean;
}

export function createBrowserLifecycle(hooks: LifecycleHooks) {
  const state: LifecycleState = {
    browser: undefined,
    starting: undefined,
    closing: undefined,
    retiring: undefined,
    discarding: false,
  };

  const start = async (): Promise<DriverBrowser> => {
    // 两个浏览器不能同用一份资料目录：等上一份收场再启动。
    await state.retiring;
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
      if (state.browser === launched) {
        state.browser = undefined;
        hooks.onGone();
      }
    });
    state.browser = launched;
    return launched;
  };

  /** 把当前这一份摘下来：从此不再交出去用，它的页面全部作废。 */
  const detach = (): DriverBrowser | undefined => {
    const current = state.browser;
    state.browser = undefined;
    hooks.onGone();
    return current;
  };

  /** 把一段收场工作记为「上一份还在收场」；它失败也不卡住之后的启动。 */
  const retireWith = (work: Promise<void>) => {
    const settled = work
      .catch(() => undefined)
      .finally(() => {
        if (state.retiring === settled) {
          state.retiring = undefined;
        }
      });
    state.retiring = settled;
  };

  const shutdown = async () => {
    await state.starting?.catch(() => undefined);
    await state.retiring;
    await detach()?.close();
  };

  const assertOpen = () => {
    if (state.closing !== undefined) {
      throw new BrowserKernelError('BROWSER_CLOSED');
    }
  };

  return {
    isRunning: () => state.browser !== undefined,
    ensure: () => ensureBrowser(state, start, assertOpen),
    /**
     * 空闲回收：正常关闭当前这一份浏览器并等它退出，但不是终态，下一次 `ensure` 重新启动。
     * 没在运行、正在启动或已经关闭时什么都不做。关不干净也不抛：那时下一次启动会如实报失败。
     */
    recycle(): void {
      const current = state.browser;
      if (state.closing !== undefined || current === undefined) {
        return;
      }
      detach();
      retireWith(current.close());
    },
    /**
     * 清除：正常关闭当前这一份浏览器并等它退出，然后执行 `wipe`；不是终态。正在启动的等它
     * 起来再关；被回收的那一份还在退出的等它退完。从调用这一刻起，`ensure` 一律排在清除之后
     * 才启动浏览器，所以 `wipe` 进行时没有浏览器在用这份资料。关不掉就不执行 `wipe`。
     * 关闭或 `wipe` 失败时以原始错误拒绝，但不卡住之后的启动。
     */
    async clear(wipe: () => Promise<void>): Promise<void> {
      assertOpen();
      const launching = state.starting;
      const before = state.retiring;
      state.discarding = launching !== undefined;
      // 已经在运行的那一份立刻摘下，免得此后的 `ensure` 再把它交出去。
      let current = detach();
      const work = (async () => {
        await before;
        if (launching !== undefined) {
          await launching.catch(() => undefined);
          current = detach();
          state.discarding = false;
        }
        await current?.close();
        await wipe();
      })();
      retireWith(work);
      await work;
    },
    close(): Promise<void> {
      state.closing ??= shutdown();
      return state.closing;
    },
  };
}

async function ensureBrowser(
  state: LifecycleState,
  start: () => Promise<DriverBrowser>,
  assertOpen: () => void,
): Promise<DriverBrowser> {
  for (;;) {
    assertOpen();
    if (state.discarding) {
      // 正在启动的那一份要被清除关掉：等清除收场后另起一份。
      await state.retiring;
      continue;
    }
    if (state.browser !== undefined) {
      return state.browser;
    }
    state.starting ??= start().finally(() => {
      state.starting = undefined;
    });
    const started = await state.starting;
    // 启动途中被要求关闭：这份浏览器马上就要关掉，不能再交出去用。
    assertOpen();
    if (state.browser === started && !state.discarding) {
      return started;
    }
  }
}
