/** 每个界面只能通过其宿主绑定的端口修改自己的位置，内容为可序列化的纯导航状态。 */
let locations: Readonly<Record<string, string | null>> = {};
const listeners = new Set<() => void>();
export const surfaceLocations = {
  snapshot: () => locations,
  subscribe(notify: () => void) {
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  },
  restore(value: Readonly<Record<string, string | null>>) {
    locations = value;
    listeners.forEach((notify) => notify());
  },
};
export function surfaceLocationPort(owner: string) {
  return {
    read: () => locations[owner] ?? null,
    write(value: string | null) {
      if ((locations[owner] ?? null) === value) {
        return;
      }
      surfaceLocations.restore({ ...locations, [owner]: value });
    },
    subscribe(notify: () => void) {
      let previous = locations[owner] ?? null;
      return surfaceLocations.subscribe(() => {
        const next = locations[owner] ?? null;
        if (next !== previous) {
          previous = next;
          notify();
        }
      });
    },
  };
}
/** 平台自有集合也使用同一位置端口，不另外维护历史栈。 */
export function pageLocationPort(owner: string) {
  const port = surfaceLocationPort(owner);
  return {
    async call(_method: string, input: Readonly<Record<string, unknown>> = {}) {
      if (typeof input.value === 'string' || input.value === null) {
        port.write(input.value);
      }
      return port.read();
    },
    onLocation(listener: (value: string | null) => void) {
      return port.subscribe(() => listener(port.read()));
    },
  };
}

let history: { goBack(): void; goForward(): void } | undefined;
export function registerSurfaceHistory(value: NonNullable<typeof history>) {
  history = value;
  return () => {
    if (history === value) {
      history = undefined;
    }
  };
}
export function navigateSurfaceHistory(direction: 'back' | 'forward') {
  if (direction === 'back') {
    history?.goBack();
  } else {
    history?.goForward();
  }
}
