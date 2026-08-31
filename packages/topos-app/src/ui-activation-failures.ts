type FailureObserver = (owner: string, message: string) => void;

export const appUiActivationFailures = new Map<string, string>();
/** 注册成功但发生局部降级；与加载失败分别保存，不能互相覆盖。 */
export const appUiActivationWarnings = new Map<string, string>();
const observers = new Set<FailureObserver>();
const warningObservers = new Set<FailureObserver>();

function notify(observer: FailureObserver, owner: string, message: string): void {
  try {
    observer(owner, message);
  } catch (error) {
    // 反馈出口本身失败时保留诊断，不能递归触发同一个出口。
    appUiActivationFailures.set('topos.app:feedback', String(error));
  }
}

export function reportUiActivationFailure(owner: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  appUiActivationFailures.set(owner, message);
  for (const observer of observers) {
    notify(observer, owner, message);
  }
}

export function subscribeUiActivationFailures(observer: FailureObserver): () => void {
  observers.add(observer);
  for (const [owner, message] of [...appUiActivationFailures]) {
    notify(observer, owner, message);
  }
  return () => {
    observers.delete(observer);
  };
}

export function reportUiActivationWarning(owner: string, message: string): void {
  appUiActivationWarnings.set(owner, message);
  for (const observer of warningObservers) {
    notify(observer, owner, message);
  }
}

export function subscribeUiActivationWarnings(observer: FailureObserver): () => void {
  warningObservers.add(observer);
  for (const [owner, message] of [...appUiActivationWarnings]) {
    notify(observer, owner, message);
  }
  return () => {
    warningObservers.delete(observer);
  };
}
