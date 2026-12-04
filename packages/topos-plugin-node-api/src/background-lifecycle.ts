/** 后台 owner 的退出检查与短期冻结；未知状态必须返回阻止原因。 */
export interface BackgroundLifecycleParticipant {
  read(): Promise<readonly string[]>;
  prepare(): Promise<() => void>;
}

/** 观察服务没有需要阻止退出的操作，可直接关闭。 */
export const idleBackgroundLifecycle: BackgroundLifecycleParticipant = Object.freeze({
  read: async () => [],
  prepare: async () => () => undefined,
});

/** 同步封住新工作；已接收的工作持续计入阻塞，直到收尾完成。 */
export function createBackgroundLifecycle(isBusy: () => boolean = () => false) {
  let frozen = false;
  let active = 0;
  return {
    get frozen() {
      return frozen;
    },
    async read() {
      return active > 0 || isBusy() ? ['background-operation-active'] : [];
    },
    async prepare() {
      frozen = true;
      return () => {
        frozen = false;
      };
    },
    async run<T>(operation: () => Promise<T>): Promise<T> {
      if (frozen) {
        throw new Error('应用正在准备退出。请取消退出后重试。');
      }
      active += 1;
      try {
        return await operation();
      } finally {
        active -= 1;
      }
    },
  };
}
