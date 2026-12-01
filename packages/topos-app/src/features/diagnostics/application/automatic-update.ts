/** 调度器只发自动意图；原生层再次检查偏好、构建类型与签名源。 */
export function scheduleAutomaticUpdates(invoke: (action: string) => Promise<unknown>) {
  let active = true;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout>;
  const schedule = (delay: number) => {
    timer = setTimeout(() => void check(), delay);
  };
  const check = async () => {
    try {
      const state = (await invoke('auto')) as { phase: string };
      failures = state.phase === 'failed' ? failures + 1 : 0;
    } catch {
      failures += 1;
    }
    if (active) {
      schedule(
        failures ? Math.min(60_000 * 2 ** Math.min(failures - 1, 9), 6 * 3600_000) : 6 * 3600_000,
      );
    }
  };
  schedule(10_000);
  return () => {
    active = false;
    clearTimeout(timer);
  };
}
