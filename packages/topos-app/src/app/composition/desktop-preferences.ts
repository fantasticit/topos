import { useEffect } from 'react';

import { rememberDesktopPreference } from '@/features/preferences/data/index.js';
import {
  canControlDesktopSystem,
  setKeepAwake,
  type DesktopSystemGlobals,
} from '@/platform/desktop/desktop-system.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { reportTo } from '@/shared/lib/report-error.js';
type DesktopPreferenceAction =
  | {
      readonly type: 'hydrate';
      readonly keepAwake?: boolean;
      readonly clientNotifications?: boolean;
    }
  | { readonly type: 'error'; readonly message: string };

type Dispatch = (action: DesktopPreferenceAction) => void;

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
  const controllable = canControlDesktopSystem(window);
  if (controllable) {
    await setKeepAwake(window, enabled);
  }
  try {
    await rememberDesktopPreference(bridge, 'background', enabled);
  } catch (error) {
    if (controllable) {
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

export function useDesktopPreferenceSynchronization(input: {
  readonly bridge: HostBridge | undefined;
  readonly bootstrapped: boolean;
  readonly keepAwake: boolean;
  readonly dispatch: Dispatch;
}): void {
  useDesktopBackgroundSynchronization({
    bridge: input.bridge,
    bootstrapped: input.bootstrapped,
    enabled: input.keepAwake,
    dispatch: input.dispatch,
  });
}

export async function synchronizeDesktopBackground(input: {
  readonly globals: DesktopSystemGlobals;
  readonly bridge: HostBridge | undefined;
  readonly enabled: boolean;
  readonly dispatch: Dispatch;
}): Promise<void> {
  try {
    await setKeepAwake(input.globals, input.enabled);
  } catch (error) {
    if (input.enabled) {
      if (input.bridge !== undefined) {
        await rememberDesktopPreference(input.bridge, 'background', false).catch(() => undefined);
      }
      await setKeepAwake(input.globals, false).catch(() => undefined);
      input.dispatch({ type: 'hydrate', keepAwake: false });
    }
    throw error;
  }
}
