import { useEffect } from 'react';

import { reportTo } from './app-flows.js';
import { canControlDesktopSystem, setBackgroundEnabled, setKeepAwake } from './desktop-system.js';
import { rememberDesktopPreference } from './host-commands.js';
import type { HostBridge } from './host-bridge.js';
import type { LiveAction } from './live-state.js';

type Dispatch = (action: LiveAction) => void;

export function desktopPreferencePortsOf(
  bridge: HostBridge | undefined,
  dispatch: Dispatch,
): {
  readonly onSaveKeepAwake?: (enabled: boolean) => Promise<void>;
  readonly onSaveClientNotifications?: (enabled: boolean) => Promise<void>;
} {
  if (bridge === undefined) {
    return {};
  }
  return {
    onSaveKeepAwake: async (enabled) => saveKeepAwake(bridge, dispatch, enabled),
    onSaveClientNotifications: async (enabled) => {
      await rememberDesktopPreference(bridge, 'client-notifications', enabled);
      dispatch({ type: 'hydrate', clientNotifications: enabled });
    },
  };
}

async function saveKeepAwake(bridge: HostBridge, dispatch: Dispatch, enabled: boolean) {
  if (canControlDesktopSystem(window)) {
    await setKeepAwake(window, enabled);
  }
  let persisted = false;
  try {
    await rememberDesktopPreference(bridge, 'background', enabled);
    persisted = true;
    if (canControlDesktopSystem(window)) {
      await setBackgroundEnabled(window, enabled);
    }
  } catch (error) {
    if (persisted) {
      await rememberDesktopPreference(bridge, 'background', !enabled).catch(() => undefined);
    }
    if (canControlDesktopSystem(window)) {
      await setBackgroundEnabled(window, !enabled).catch(() => undefined);
      await setKeepAwake(window, !enabled).catch(() => undefined);
    }
    throw error;
  }
  dispatch({ type: 'hydrate', keepAwake: enabled });
}

export function useDesktopBackgroundSynchronization(input: {
  readonly bridge: HostBridge | undefined;
  readonly bootstrapped: boolean;
  readonly enabled: boolean;
  readonly dispatch: Dispatch;
}): void {
  const { bridge, bootstrapped, dispatch, enabled } = input;
  useEffect(() => {
    if (!bootstrapped || !canControlDesktopSystem(window)) {
      return;
    }
    void setKeepAwake(window, enabled)
      .then(async () => setBackgroundEnabled(window, enabled))
      .catch(async (error: unknown) => {
        if (enabled && bridge !== undefined) {
          await rememberDesktopPreference(bridge, 'background', false).catch(() => undefined);
          dispatch({ type: 'hydrate', keepAwake: false });
        }
        reportTo(dispatch)(error);
      });
  }, [bridge, bootstrapped, enabled, dispatch]);
}
