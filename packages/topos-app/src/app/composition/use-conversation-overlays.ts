import { useMemo } from 'react';

import { useSurfaceNavigation } from './use-surface-navigation.js';

import type { AppAction } from '@/app/composition/app-state.js';
import { disabledOwnersOf, dockPluginInfoOf } from '@/app/composition/plugin-activity-info.js';
import { conversationOverlaySurfaces } from '@/app/composition/use-root-derivations.js';
import {
  catalogInspectorSurfaces,
  catalogTranscriptCardSurfaces,
  pluginConfigEntries,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';

/**
 * 会话依附的两类插件界面：工作栏打开的观察面（conversation-overlay）与检视列分区
 * （conversation-inspector）。App 只按目录声明排布，不认识任何插件。
 */
export function useConversationOverlays(
  live: {
    readonly pluginCatalog: readonly PluginCatalogRow[];
    readonly capabilities: Parameters<typeof pluginConfigEntries>[1];
  },
  current:
    | { readonly presentation?: { readonly pinned?: boolean | undefined } | undefined }
    | null
    | undefined,
  dispatch: (action: AppAction) => void,
) {
  const { pluginCatalog: catalog, capabilities } = live;
  const entries = useMemo(
    () => pluginConfigEntries(catalog, capabilities),
    [catalog, capabilities],
  );
  const navigation = useSurfaceNavigation({ routes: [], configEntries: entries, dispatch });
  const pinned = current?.presentation?.pinned === true;
  return useMemo(() => {
    // 「插件」页直接呈现插件组，不再经过单项页签。
    const onManagePlugins = () => dispatch({ type: 'route', route: 'plugins' });
    return {
      surfaces: conversationOverlaySurfaces(catalog, pinned),
      catalog,
      inspector: {
        surfaces: catalogInspectorSurfaces(catalog),
        catalog,
        onManagePlugins,
        navigation,
        openConversation: (_workspaceId: string, sessionId: string) =>
          dispatch({ type: 'select-session', sessionId }),
      },
      // 实时卡实例的界面（design §23.22）：转录里一组实例交给 owner 的哪个界面画。
      transcriptCards: { surfaces: catalogTranscriptCardSurfaces(catalog), onManagePlugins },
      // 插件转录卡与活动面板的处境：依赖图、停用态与插件名（design §23.9）。
      activity: {
        plugins: dockPluginInfoOf(catalog, onManagePlugins),
        disabledOwners: disabledOwnersOf(catalog),
      },
    };
  }, [catalog, dispatch, pinned, navigation]);
}
