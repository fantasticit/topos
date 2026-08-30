import type { UiDisposer } from './types.js';

export interface UiRegistryOptions {
  /** 观察者失效只降级该观察者；未提供出口时仍保证注册与资源释放继续。 */
  readonly onObserverError?: ((error: unknown) => void) | undefined;
}

export function createRegistryNotifications(options: UiRegistryOptions) {
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        try {
          options.onObserverError?.(error);
        } catch {
          // 诊断出口也不拥有中断注册事务或清理的权力。
        }
      }
    }
  };
  const subscribe = (listener: () => void): UiDisposer => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return { notify, subscribe };
}
