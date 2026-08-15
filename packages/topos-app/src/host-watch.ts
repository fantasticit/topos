import type { HostBridge } from './host-bridge.js';
import type { HostEndpoint } from './host-endpoint.js';

export const HOST_RETRY_MS = [250, 500, 1000, 2000, 4000] as const;

export function onSidecarExit(stopping: () => boolean, respawn: () => void): () => void {
  return () => {
    if (stopping()) {
      return;
    }
    respawn();
  };
}

export async function watchHostBridge(options: {
  signal: AbortSignal;
  resolveEndpoint: () => Promise<HostEndpoint | undefined>;
  connect: (endpoint: HostEndpoint) => Promise<HostBridge>;
  onBridge: (bridge: HostBridge | undefined) => void;
  onError: (message: string) => void;
  pause?: (ms: number) => Promise<void>;
}): Promise<void> {
  const pause = options.pause ?? sleep;
  let attempt = 0;
  while (!options.signal.aborted) {
    const endpoint = await options.resolveEndpoint();
    if (endpoint === undefined || options.signal.aborted) {
      return;
    }
    try {
      const bridge = await options.connect(endpoint);
      if (options.signal.aborted) {
        bridge.close();
        return;
      }
      attempt = 0;
      options.onBridge(bridge);
      await settle(bridge, options.signal);
      options.onBridge(undefined);
    } catch (error) {
      if (options.signal.aborted) {
        return;
      }
      options.onError(error instanceof Error ? error.message : String(error));
    }
    if (options.signal.aborted) {
      return;
    }
    const delay = HOST_RETRY_MS[Math.min(attempt, HOST_RETRY_MS.length - 1)] ?? 4000;
    attempt += 1;
    await pause(delay);
  }
}

function settle(bridge: HostBridge, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
      bridge.close();
      resolve();
    };
    signal.addEventListener('abort', onAbort);
    void bridge.closed.then(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
