import { useEffect } from 'react';

import { loadWorkspaceAssets } from '@/features/launchpad/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { refreshPluginCommands } from './host-commands.js';
import type { LiveAction } from './live-state.js';

/**
 * catalog 信封只负责失效；真正的事实始终重新从 Host 读取。
 *
 * 两样一起重读：工作区资产（召唤目录、头像）与插件命令表。后者是进程级的，
 * 没打开工作区时也要重读——目录变了，输入框里的命令与插件页上的未生效段落都可能变。
 */
export function useCatalogInvalidation(
  bridge: HostBridge | undefined,
  workspaceId: string,
  revision: number,
  dispatch: (action: LiveAction) => void,
): void {
  useEffect(() => {
    if (revision === 0 || bridge === undefined) {
      return;
    }
    void refreshPluginCommands(bridge, dispatch);
    if (workspaceId === '') {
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
