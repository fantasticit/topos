import { useEffect, useLayoutEffect, useState } from 'react';
import { createUiAppearance } from '@/ui-appearance.js';
import { createUiServices } from '@/ui-services.js';
import { appUiModuleHost } from '@/ui-extensions.js';
import type { AppAction, AppState } from '@/app-state.js';
import type { HostBridge } from '@/host-bridge.js';

/** 集成用例使用发行目录中的真实插件连接，加上真实 App 外观/配置代理。 */
export function useThemeConnection(
  bridge: HostBridge | undefined,
  state: AppState,
  dispatch: (action: AppAction) => void,
  onError?: (error: unknown) => void,
): void {
  const [appearance] = useState(() => createUiAppearance(state, dispatch));
  useLayoutEffect(() => appearance.update(state), [appearance, state]);
  useEffect(() => {
    if (bridge === undefined) {
      return;
    }
    const module = appUiModuleHost.module('@topos/plugin-app-theme');
    if (module?.connect === undefined) {
      throw new Error('主题插件未分发连接入口');
    }
    const services = createUiServices(bridge, dispatch)(module.owner);
    let closed = false;
    let cleanup: (() => void) | undefined;
    void Promise.resolve(
      module.connect({
        ...services,
        appearance,
        feedback: { error: (message) => onError?.(new Error(message)) },
      }),
    ).then((dispose) => {
      if (typeof dispose !== 'function') {
        return;
      }
      if (closed) {
        dispose();
      } else {
        cleanup = dispose;
      }
    });
    return () => {
      closed = true;
      cleanup?.();
    };
  }, [bridge, appearance, dispatch]);
}
