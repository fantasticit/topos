import { useMemo } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { WorkbarSubpage } from '@/app/shell/AppWorkbar.js';
import { pluginConfigEntries, type PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { CapabilityRow } from '@/platform/host/contracts/capability-listings.js';

/**
 * 工作栏的二级页面包屑：此刻正开着某个插件的配置二级页，且目录里认得它时才有。
 * 标题来自目录的 `capability.title`，返回即关闭二级页。
 */
export function usePluginConfigCrumb(
  state: Pick<AppState, 'route' | 'pluginConfig'>,
  catalog: readonly PluginCatalogRow[],
  capabilities: readonly CapabilityRow[],
  dispatch: (action: AppAction) => void,
): WorkbarSubpage | undefined {
  const pluginId = state.route === 'plugins' ? state.pluginConfig?.pluginId : undefined;
  const source = state.pluginConfig?.returnSettings;
  const title = useMemo(
    () =>
      pluginId === undefined
        ? undefined
        : pluginConfigEntries(catalog, capabilities).find((entry) => entry.pluginId === pluginId)
            ?.title,
    [pluginId, catalog, capabilities],
  );
  return useMemo(
    () =>
      title === undefined
        ? undefined
        : {
            title,
            ...(source === undefined
              ? {}
              : { parentTitle: '设置', backLabel: `返回${source.title}设置` }),
            onBack: () => dispatch({ type: 'close-plugin-config' }),
          },
    [title, dispatch, source],
  );
}
