import { useEffect } from 'react';

import { reportTo } from './app-flows.js';
import {
  canControlDesktopSystem,
  setBackgroundEnabled,
  setKeepAwake,
  type DesktopSystemGlobals,
} from './desktop-system.js';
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
    void synchronizeDesktopBackground({
      globals: window,
      bridge,
      enabled,
      dispatch,
    }).catch(reportTo(dispatch));
  }, [bridge, bootstrapped, enabled, dispatch]);
}

export async function synchronizeDesktopBackground(input: {
  readonly globals: DesktopSystemGlobals;
  readonly bridge: HostBridge | undefined;
  readonly enabled: boolean;
  readonly dispatch: Dispatch;
}): Promise<void> {
  try {
    await setKeepAwake(input.globals, input.enabled);
    await setBackgroundEnabled(input.globals, input.enabled);
  } catch (error) {
    if (input.enabled) {
      if (input.bridge !== undefined) {
        await rememberDesktopPreference(input.bridge, 'background', false).catch(() => undefined);
      }
      await setBackgroundEnabled(input.globals, false).catch(() => undefined);
      await setKeepAwake(input.globals, false).catch(() => undefined);
      input.dispatch({ type: 'hydrate', keepAwake: false });
    }
    throw error;
  }
}
