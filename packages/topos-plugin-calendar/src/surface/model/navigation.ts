/** 嵌入界面由独立模块实例加载，定位经当前浏览器标签页存储及事件通信。 */
const KEY = 'topos.calendar.navigation';
let request: { day: string; sequence: number } | undefined;
let stored: string | null = null;
const listeners = new Set<() => void>();
const claimed = new WeakSet<object>();
function snapshot() {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw !== stored) {
      stored = raw;
      const parsed = JSON.parse(raw ?? 'null') as typeof request;
      request =
        parsed !== null &&
        parsed !== undefined &&
        /^\d{4}-\d{2}-\d{2}$/.test(parsed.day) &&
        Number.isSafeInteger(parsed.sequence)
          ? parsed
          : undefined;
    }
  } catch {
    /* 存储不可用时退回当前模块内定位。 */
  }
  return request;
}
function publish() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(request ?? null));
  } catch {
    /* 保留当前模块状态。 */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(KEY));
  }
  listeners.forEach((listener) => listener());
}
export const calendarNavigation = {
  claim(target: { sequence: number }) {
    try {
      if (sessionStorage.getItem(`${KEY}.handled`) === String(target.sequence)) {
        return false;
      }
      sessionStorage.setItem(`${KEY}.handled`, String(target.sequence));
    } catch {
      if (claimed.has(target)) {
        return false;
      }
      claimed.add(target);
    }
    return true;
  },
  clear() {
    request = undefined;
    publish();
  },
  snapshot,
  subscribe(listener: () => void) {
    if (typeof window !== 'undefined') {
      window.addEventListener(KEY, listener);
      return () => window.removeEventListener(KEY, listener);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  open(day: string) {
    request = { day, sequence: Math.max(Date.now(), (snapshot()?.sequence ?? 0) + 1) };
    publish();
  },
};
