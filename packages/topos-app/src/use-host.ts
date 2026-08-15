import { useEffect, useState } from 'react';

import { openHostBridge, type HostBridge } from './host-bridge.js';
import { bootstrapHost } from './host-commands.js';
import { discoverHostEndpoint, readHostEndpoint } from './host-endpoint.js';
import { watchHostBridge } from './host-watch.js';
import type { LiveAction } from './live-state.js';

export function useHostRuntime(
  injected: HostBridge | undefined,
  liveDispatch: (action: LiveAction) => void,
): HostBridge | undefined {
  const [bridge, setBridge] = useState<HostBridge | undefined>(injected);
  useEffect(() => {
    if (injected !== undefined) {
      setBridge(injected);
      const stop = injected.subscribe((envelope) => {
        liveDispatch({ type: 'envelope', envelope });
      });
      void bootstrapHost(injected, liveDispatch).catch((error: unknown) => {
        liveDispatch({
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
      return stop;
    }
    if (readHostEndpoint(window) === undefined) {
      return undefined;
    }
    const ac = new AbortController();
    void watchHostBridge({
      signal: ac.signal,
      resolveEndpoint: () => discoverHostEndpoint(window),
      connect: (endpoint) => openHostBridge(endpoint),
      onBridge: (next) => {
        setBridge(next);
        if (next === undefined) {
          liveDispatch({ type: 'connected', connected: false });
          return;
        }
        next.subscribe((envelope) => {
          liveDispatch({ type: 'envelope', envelope });
        });
        void bootstrapHost(next, liveDispatch).catch((error: unknown) => {
          liveDispatch({
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        });
      },
      onError: (message) => {
        liveDispatch({ type: 'error', message });
      },
    });
    return () => {
      ac.abort();
    };
  }, [injected, liveDispatch]);
  return bridge;
}
