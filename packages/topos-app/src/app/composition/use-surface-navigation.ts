import { useMemo } from 'react';

import {
  pluginConfigIdOf,
  pluginConfigPaneOf,
  pluginConfigTargets,
  type PluginCatalogSurface,
  type PluginConfigEntry,
} from '@/features/capabilities/data/index.js';
import type { AppAction } from '@/app/composition/app-state.js';

/** 「设置 → 模型」的平台句柄；页面导航与会话页插件界面共用这一个。 */
export const MODEL_SETTINGS_HANDLE = 'platform-route:model-settings';

/**
 * 交给插件界面的 `navigation`（`navigation.targets` / `navigation.open` 的唯一来源）：
 * 平台自有目的地 + 每个 route 界面一个句柄 + 每个**声明了配置能力**的插件一个配置二级页句柄。
 * 句柄只由目录与能力表算出，平台不认识任何一个插件。
 */
export function useSurfaceNavigation(input: {
  readonly routes: readonly PluginCatalogSurface[];
  readonly configEntries: readonly PluginConfigEntry[];
  readonly dispatch: (action: AppAction) => void;
}) {
  const { routes, configEntries, dispatch } = input;
  return useMemo(() => {
    const routeHandles = Object.fromEntries(
      routes.map((surface) => [surface.id, `plugin-route:${surface.pluginId}:${surface.id}`]),
    );
    const targets: Readonly<Record<string, string>> = {
      configureModel: MODEL_SETTINGS_HANDLE,
      resources: 'platform-route:resources',
      workspaces: 'platform-route:workspaces',
      ...routeHandles,
      ...pluginConfigTargets(configEntries),
    };
    return {
      targets,
      open(handle: string) {
        if (handle === 'platform-route:resources') {
          dispatch({ type: 'route', route: 'plugins' });
          return;
        }
        if (handle === MODEL_SETTINGS_HANDLE) {
          dispatch({ type: 'open-settings', pane: 'model' });
          return;
        }
        if (handle === 'platform-route:workspaces') {
          dispatch({ type: 'route', route: 'launchpad' });
          return;
        }
        const pane = pluginConfigPaneOf(handle, configEntries);
        if (pane !== null) {
          dispatch({ type: 'open-settings', pane });
          return;
        }
        const configId = pluginConfigIdOf(handle);
        if (configId !== null) {
          if (configEntries.some((entry) => entry.pluginId === configId)) {
            dispatch({ type: 'open-plugin-config', pluginId: configId });
          }
          return;
        }
        const target = routes.find((surface) => routeHandles[surface.id] === handle);
        if (target !== undefined) {
          dispatch({ type: 'route', route: target.id });
        }
      },
    };
  }, [routes, configEntries, dispatch]);
}
