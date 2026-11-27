import { useEffect } from 'react';

import { loadWorkspaceAssets } from '@/features/launchpad/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { refreshPluginCatalog, refreshPluginCommands, reloadSessions } from './host-commands.js';
import type { LiveAction } from './live-state.js';

/**
 * catalog 信封只负责失效；真正的事实始终重新从 Host 读取。
 *
 * 三样一起重读：工作区资产（召唤目录、头像）、插件命令表与插件目录。后两者是进程级的，
 * 没打开工作区时也要重读——目录变了，输入框里的命令、插件页上的未生效段落与各处插件界面都可能变。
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
    void refreshPluginCatalog(bridge, dispatch);
    if (workspaceId === '') {
      return;
    }
    void reloadSessions(bridge, workspaceId, dispatch);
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
