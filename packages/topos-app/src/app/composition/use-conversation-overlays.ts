import { useMemo } from 'react';

import type { AppAction } from '@/app/composition/app-state.js';
import { conversationOverlaySurfaces } from '@/app/composition/use-root-derivations.js';
import {
  catalogInspectorSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';

/**
 * 会话依附的两类插件界面：工作栏打开的观察面（conversation-overlay）与检视列分区
 * （conversation-inspector）。App 只按目录声明排布，不认识任何插件。
 */
export function useConversationOverlays(
  catalog: readonly PluginCatalogRow[],
  current:
    | { readonly presentation?: { readonly pinned?: boolean | undefined } | undefined }
    | null
    | undefined,
  dispatch: (action: AppAction) => void,
) {
  const pinned = current?.presentation?.pinned === true;
  return useMemo(
    () => ({
      surfaces: conversationOverlaySurfaces(catalog, pinned),
      inspector: {
        surfaces: catalogInspectorSurfaces(catalog),
        // 「插件」页缺省落在「插件」页签（AppPanes 的 defaultTab）。
        onManagePlugins: () => dispatch({ type: 'route', route: 'plugins' }),
      },
    }),
    [catalog, dispatch, pinned],
  );
}
