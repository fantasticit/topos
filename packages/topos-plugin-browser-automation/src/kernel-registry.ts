/**
 * 每个用户一份内核（一个浏览器进程、一份资料目录）。
 *
 * 用户作用域失效时由生命周期贡献调 `closeUser` 关掉它；内核关闭是终态，下次需要时
 * `acquire` 另建一个。
 */
import type { BrowserKernel } from './kernel/types.js';

export function createKernelRegistry() {
  const kernels = new Map<string, BrowserKernel>();
  return {
    /** 取该用户的内核；没有就用 `create` 建一个并记下。 */
    acquire(userId: string, create: () => BrowserKernel): BrowserKernel {
      const existing = kernels.get(userId);
      if (existing !== undefined) {
        return existing;
      }
      const created = create();
      kernels.set(userId, created);
      return created;
    },
    /**
     * 会话结束：关掉它的全部标签页，浏览器继续运行。会话标识本身不重复，所以不必知道它
     * 属于哪个用户，逐个内核问一遍即可；没有这个会话标签页的内核什么都不做。
     */
    async endSession(sessionId: string): Promise<void> {
      await Promise.all([...kernels.values()].map((kernel) => kernel.endSession(sessionId)));
    },
    /** 关掉该用户的浏览器并等它退出；没有内核时什么都不做。 */
    async closeUser(userId: string): Promise<void> {
      const kernel = kernels.get(userId);
      kernels.delete(userId);
      await kernel?.close();
    },
  };
}

export type KernelRegistry = ReturnType<typeof createKernelRegistry>;

/** 本插件进程内唯一的一份登记。 */
export const browserKernels = createKernelRegistry();
