type LocationListener = (value: string | null) => void;
/** 导航状态通过已握手的独占端口交付，不接受来自普通 window 消息的状态。 */
export function createLocationFeed() {
  const listeners = new Set<LocationListener>();
  return {
    receive(message: unknown): boolean {
      if (message === null || typeof message !== 'object') {
        return false;
      }
      const value = message as { kind?: unknown; value?: unknown };
      if (
        value.kind !== 'topos.surface.location' ||
        !(value.value === null || (typeof value.value === 'string' && value.value.length <= 16384))
      ) {
        return false;
      }
      listeners.forEach((listener) => listener(value.value as string | null));
      return true;
    },
    subscribe(listener: LocationListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear() {
      listeners.clear();
    },
  };
}
