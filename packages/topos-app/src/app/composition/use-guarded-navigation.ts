import { resolveConversation } from './resolve-conversation.js';
import type { PluginCatalogRow } from '@/features/capabilities/model/index.js';
import { surfaceLocations } from '@/app/routing/surface-location-store.js';
import type { NavigationLocation } from '@/app/shell/use-navigation-history.js';
import { useCallback, useMemo, useRef } from 'react';
import { useNavigationGuard } from '@/shared/ui/NavigationGuard.js';
import type { AppAction, AppState } from './app-state.js';
import { createWorkspaceCommands, createModelAction } from './workspace-commands.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';

function changesContext(action: AppAction, current: AppState) {
  if (action.type === 'route') {
    return (
      action.root === true || action.route !== current.route || current.pluginConfig !== undefined
    );
  }
  if (action.type === 'select-session') {
    return action.sessionId !== current.currentSessionId;
  }
  if (action.type === 'begin') {
    return (
      action.sessionId !== current.currentSessionId || action.workspaceId !== current.workspaceId
    );
  }
  if (action.type === 'workspace') {
    return Boolean(current.workspaceId) && action.workspaceId !== current.workspaceId;
  }
  if (action.type === 'open-plugin-config') {
    return true;
  }
  if (action.type === 'compose-prompt') {
    return action.text !== '' && action.keepRoute !== true;
  }
  return false;
}
/** 用户导航与运行期状态更新分开；同一会话的流式更新不弹离开确认。 */
export function useGuardedAppDispatch(
  dispatch: (action: AppAction) => void,
  current: AppState,
  catalog: readonly PluginCatalogRow[] = [],
) {
  const request = useNavigationGuard();
  const latest = useRef(current);
  latest.current = current;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  return useCallback(
    (action: AppAction) => {
      const navigate = () => {
        if (action.type === 'route' && action.root === true) {
          resetModuleLocation(action.route, latest.current.workspaceId, catalogRef.current);
        }
        dispatch(action);
      };
      if (changesContext(action, latest.current)) {
        void request(navigate);
      } else {
        navigate();
      }
    },
    [dispatch, request],
  );
}
export function useGuardedWorkspaceCommands(input: Parameters<typeof createWorkspaceCommands>[0]) {
  const request = useNavigationGuard();
  const commands = createWorkspaceCommands(input);
  const handleModelAction = useMemo(
    () => createModelAction(input.bridge, input.dispatchLive),
    [input.bridge, input.dispatchLive],
  );
  return {
    ...commands,
    handleModelAction,
    handleBrowseHistory: (target: NavigationLocation) => {
      // 工作区与页面作为一次导航确认，不能分别请求而导致部分恢复。
      return request(async () => {
        if (target.sessionId) {
          if (!input.bridge) {
            throw new Error('后台服务尚未连接，请恢复连接后重试。');
          }
          const session = await resolveConversation(
            input.bridge,
            target.workspaceId,
            target.sessionId,
          );
          input.dispatchLive({ type: 'put-session', session });
        }
        if (target.workspaceId !== input.state.workspaceId) {
          commands.handleSelectWorkspace(target.workspaceId);
        }
        surfaceLocations.restore(target.views ?? {});
        input.dispatch({ type: 'restore-location', location: target });
      });
    },
    handleNew: () => request(commands.handleNew).then(() => undefined),
    /** 另开会话并带过输入；离开确认被取消或会话没建成都回 `false`，调用方据此放回草稿。 */
    handleNewWithModel: async (selection: ModelSelection, draft: string) => {
      let started = false;
      const accepted = await request(async () => {
        started = await commands.handleNewWithModel(selection, draft);
      });
      return accepted && started;
    },
    handleSelectWorkspace: (id: string) => {
      void request(() => commands.handleSelectWorkspace(id));
    },
    handleCreateWorkspace: (id: string, root?: string) =>
      request(() => commands.handleCreateWorkspace(id, root)).then((accepted) => {
        if (!accepted) {
          throw new DOMException('已取消新建工作区。', 'AbortError');
        }
      }),
  };
}

/** 根入口重置其拥有的位置；历史恢复使用另一入口，不清空详情。 */
function resetModuleLocation(
  route: string,
  workspaceId: string,
  catalog: readonly PluginCatalogRow[],
) {
  const views = { ...surfaceLocations.snapshot() };
  if (route === 'plugins') {
    views['platform:catalog'] = null;
  }
  for (const plugin of catalog) {
    for (const surface of plugin.surfaces) {
      if (
        surface.id === route ||
        (route === 'plugins' && surface.collectionPlacement === 'resources')
      ) {
        views[`${plugin.id}:${surface.id}:${workspaceId}`] = null;
      }
    }
  }
  surfaceLocations.restore(views);
}
