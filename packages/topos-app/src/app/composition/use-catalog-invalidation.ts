import { useEffect } from 'react';

import { loadWorkspaceAssets } from '@/features/launchpad/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import type { LiveAction } from './live-state.js';

/** catalog 信封只负责失效；真正的事实始终重新从 Host 读取。 */
export function useCatalogInvalidation(
  bridge: HostBridge | undefined,
  workspaceId: string,
  revision: number,
  dispatch: (action: LiveAction) => void,
): void {
  useEffect(() => {
    if (revision === 0 || bridge === undefined || workspaceId === '') {
      return;
    }
    void loadWorkspaceAssets(bridge, workspaceId)
      .then((assets) => dispatch({ type: 'hydrate', ...assets }))
      .catch((error: unknown) => {
        dispatch({
          type: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      });
  }, [bridge, dispatch, revision, workspaceId]);
}
