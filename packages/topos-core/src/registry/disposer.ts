/**
 * 撤销句柄。
 *
 * 注册在 Topos 里一律是 **effect**：`register` / `on` / `use` 都返回一个撤销句柄，
 * 调用它即把这次注册从世界上抹掉。插件卸载、会话结束、测试收尾都靠它。
 *
 * 只有一条硬性性质：**幂等**。撤销发生在异常路径上（清理、超时、卸载重试），
 * 那里没人保证只调一次；若第二次撤销还有副作用，就会误伤之后同名的新注册——
 * 这类 bug 现场看起来像"注册莫名其妙丢了"，极难归因。
 */

/** 撤销句柄：调用即撤销；`disposed` 报告是否已撤销过。 */
export interface Disposer {
  (): void;
  readonly disposed: boolean;
}

/**
 * 把一个清理动作包成幂等的撤销句柄。
 *
 * 置位先于执行：即便清理动作抛错，这次撤销也已算数。宁可让调用方看到一个抛出的错，
 * 也不能让"重试撤销"把同一个副作用做第二遍。
 */
export function createDisposer(effect: () => void): Disposer {
  let disposed = false;
  const disposer = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    effect();
  };
  Object.defineProperty(disposer, 'disposed', {
    get: (): boolean => disposed,
    enumerable: true,
  });
  return disposer as Disposer;
}

/**
 * 把多个句柄合成一个，按注册的**逆序**撤销（后建先拆，与依赖方向一致）。
 *
 * 成员抛错不中断其余成员的撤销——半拆状态比全拆更糟；全部走完后抛出第一个错误，
 * 让失败可见而不是被吞掉。
 */
export function combineDisposers(...disposers: readonly Disposer[]): Disposer {
  return createDisposer(() => {
    let failure: unknown;
    let failed = false;
    for (const dispose of [...disposers].reverse()) {
      try {
        dispose();
      } catch (error) {
        if (!failed) {
          failed = true;
          failure = error;
        }
      }
    }
    if (failed) {
      throw failure;
    }
  });
}
