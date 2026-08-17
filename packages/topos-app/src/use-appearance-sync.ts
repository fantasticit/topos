import { useEffect, useRef, useState } from 'react';

import { pullAppearance, pushAppearance, type AppearanceSnapshot } from './appearance-sync.js';
import type { AppAction } from './app-state.js';
import type { HostBridge } from './host-bridge.js';

export function useAppearanceSync(
  bridge: HostBridge | undefined,
  state: AppearanceSnapshot,
  dispatch: (action: AppAction) => void,
): void {
  const hydrated = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (bridge === undefined) {
      return undefined;
    }
    // 必须同步清掉：同一轮 effect 里紧跟着的写入若还看见 true，会把缺省皮肤写回盘。
    hydrated.current = false;
    setReady(false);
    let cancelled = false;
    void pullAppearance(bridge, dispatch).finally(() => {
      if (cancelled) {
        return;
      }
      hydrated.current = true;
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [bridge, dispatch]);
  useEffect(() => {
    if (bridge === undefined || !hydrated.current || !ready) {
      return;
    }
    void pushAppearance(bridge, state);
  }, [bridge, ready, state]);
}
