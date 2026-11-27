import type { ToposHost } from '../host.js';
import type { ProcessContext } from '@topos/core';
import { runAutoArchive, waitForPendingArchive } from './auto-archive.js';
import { stopStorageMutations } from './lifecycle.js';
const services = new WeakMap<
  ProcessContext,
  { timer: ReturnType<typeof setInterval>; pendingArchive: Promise<unknown> | undefined }
>();
export function startStorageService(host: ToposHost): void {
  if (services.has(host.process)) {
    return;
  }
  const state = {
    timer: setInterval(() => {
      tick();
    }, 60_000),
    pendingArchive: undefined as Promise<unknown> | undefined,
  };
  const tick = () => {
    if (state.pendingArchive) {
      return;
    }
    state.pendingArchive = runAutoArchive(host)
      .catch(() => undefined)
      .finally(() => {
        state.pendingArchive = undefined;
      });
  };
  state.timer.unref();
  services.set(host.process, state);
}
export async function stopStorageService(runtime: ProcessContext): Promise<void> {
  stopStorageMutations(runtime);
  const state = services.get(runtime);
  if (!state) {
    return waitForPendingArchive(runtime);
  }
  clearInterval(state.timer);
  services.delete(runtime);
  await state.pendingArchive;
  await waitForPendingArchive(runtime);
}
export async function closeStorageAndBackgroundServices(
  host: ToposHost | undefined,
): Promise<void> {
  if (!host) {
    return;
  }
  await stopStorageService(host.process);
  await host.closePluginBackgroundServices();
}
