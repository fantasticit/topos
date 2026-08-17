import { useEffect, useState } from 'react';

import { pullAppearance, pushAppearance, type AppearanceSnapshot } from './appearance-sync.js';
import type { AppAction } from './app-state.js';
import type { HostBridge } from './host-bridge.js';

export function useAppearanceSync(
  bridge: HostBridge | undefined,
  state: AppearanceSnapshot,
  dispatch: (action: AppAction) => void,
  startReady: boolean,
): void {
  const [ready, setReady] = useState(startReady);
  useEffect(() => {
    if (bridge === undefined) {
      setReady(true);
      return undefined;
    }
    let cancelled = false;
    void pullAppearance(bridge, dispatch).finally(() => {
      if (!cancelled) {
        setReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [bridge, dispatch]);
  useEffect(() => {
    if (bridge === undefined || !ready) {
      return;
    }
    void pushAppearance(bridge, state);
  }, [bridge, ready, state]);
}
