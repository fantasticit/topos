import { useEffect } from 'react';
import type { HostBridge } from './host-bridge.js';
import type { AppAction } from './app-state.js';

let hydrationRequestId = 0;
/** 宿主快捷键配置独立于任何主题插件。 */
export function useComposerShortcutHydration(
  bridge: HostBridge | undefined,
  dispatch: (action: AppAction) => void,
): void {
  useEffect(() => {
    if (bridge === undefined) {
      return;
    }
    hydrationRequestId += 1;
    const requestId = hydrationRequestId;
    let closed = false;
    dispatch({ type: 'begin-composer-send-shortcut-hydration', requestId });
    void bridge
      .call('desktop.settings')
      .then((raw: unknown) => {
        if (closed) {
          return;
        }
        const value =
          typeof raw === 'object' && raw !== null && 'composerSendShortcut' in raw
            ? raw.composerSendShortcut
            : undefined;
        const shortcut = value === 'enter' || value === 'modifier-enter' ? value : undefined;
        dispatch({ type: 'hydrate-composer-send-shortcut', requestId, shortcut });
      })
      .catch(() => undefined);
    return () => {
      closed = true;
    };
  }, [bridge, dispatch]);
}
