/**
 * 每个用户一份内核（一个浏览器进程、一份资料目录）。
 *
 * 用户作用域失效时由生命周期贡献调 `closeUser` 关掉它；内核关闭是终态，下次需要时
 * `acquire` 另建一个。
 *
 * 内核启动浏览器用的程序在创建时就定了，所以登记里一并记下是哪个程序：取用时生效的程序
 * 换了（用户改了设置、本机装了别的浏览器），就关掉原来的内核另建。
 */
import type { BrowserKernel } from './kernel/types.js';

interface Entry {
  readonly kernel: BrowserKernel;
  /** 这个内核启动浏览器用的程序。 */
  readonly executable: string;
  /** 它顶替的那个内核关完的时刻；没有顶替谁则已完成。 */
  readonly retired: Promise<void>;
}

export function createKernelRegistry() {
  const entries = new Map<string, Entry>();
  return {
    /**
     * 取该用户用 `executable` 这个程序的内核；没有就用 `create` 建一个并记下。原来的内核用的
     * 是别的程序时先把它关掉——两个浏览器不能同用一份资料目录，所以等它退出之后才交出新的。
     */
    async acquire(
      userId: string,
      executable: string,
      create: () => BrowserKernel,
    ): Promise<BrowserKernel> {
      const existing = entries.get(userId);
      if (existing?.executable === executable) {
        await existing.retired;
        return existing.kernel;
      }
      const entry: Entry = {
        kernel: create(),
        executable,
        retired: existing === undefined ? Promise.resolve() : retire(existing),
      };
      entries.set(userId, entry);
      await entry.retired;
      return entry.kernel;
    },
    /**
     * 会话结束：关掉它的全部标签页，浏览器继续运行。会话标识本身不重复，所以不必知道它
     * 属于哪个用户，逐个内核问一遍即可；没有这个会话标签页的内核什么都不做。
     */
    async endSession(sessionId: string): Promise<void> {
      await Promise.all([...entries.values()].map(({ kernel }) => kernel.endSession(sessionId)));
    },
    /** 关掉该用户的浏览器并等它退出；没有内核时什么都不做。 */
    async closeUser(userId: string): Promise<void> {
      const entry = entries.get(userId);
      entries.delete(userId);
      await entry?.kernel.close();
    },
  };
}

/** 关掉被顶替的内核。关不干净也不拦新内核：那时新浏览器起不来，由它自己如实报启动失败。 */
async function retire(entry: Entry): Promise<void> {
  await entry.retired;
  await entry.kernel.close().catch(() => undefined);
}

export type KernelRegistry = ReturnType<typeof createKernelRegistry>;

/** 本插件进程内唯一的一份登记。 */
export const browserKernels = createKernelRegistry();
