import { registerSurfaceHistory } from '@/app/routing/surface-location-store.js';
import { useEffect } from 'react';
import { appMessage } from '@/shared/ui/app-statics.js';
import { MAIN_ROUTES } from '@/app/routing/nav.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { ComponentProps } from 'react';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { ShellTitlebarTools } from './ShellTitlebarTools.js';
import { useNavigationHistory, type NavigationLocation } from './use-navigation-history.js';

/** 常驻标题栏持有浏览历史；任务状态更新不重置位置，设置分页参与同一历史。 */
export function ShellNavigationTools(
  props: Omit<ComponentProps<typeof ShellTitlebarTools>, 'history' | 'shortcuts' | 'actions'> & {
    actions: Omit<ComponentProps<typeof ShellTitlebarTools>['actions'], 'onOpenSettings'>;
    hidden?: boolean;
    catalog?: readonly PluginCatalogRow[];
    state: AppState;
    dispatch(action: AppAction): void;
    navigate(location: NavigationLocation): Promise<boolean>;
    workspaces: readonly ListedWorkspace[];
  },
) {
  const history = useNavigationHistory(
    props.state,
    props.navigate,
    props.workspaces.map((workspace) => workspace.id),
    {
      available: (target) => {
        const active = props.catalog?.filter((entry) => entry.state === 'active');
        return (
          (active === undefined ||
            MAIN_ROUTES.includes(target.route as (typeof MAIN_ROUTES)[number]) ||
            active.some((entry) =>
              entry.surfaces.some((surface) => surface.id === target.route),
            )) &&
          (target.pluginConfig === undefined ||
            active === undefined ||
            active.some((entry) => entry.id === target.pluginConfig?.pluginId))
        );
      },
      notice: (message) => {
        void appMessage().info(message);
      },
    },
  );
  useEffect(() => {
    const unregister = registerSurfaceHistory(history);
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey)
      ) {
        return;
      }
      if (event.code === 'BracketLeft' || event.key === '[') {
        event.preventDefault();
        history.goBack();
      }
      if (event.code === 'BracketRight' || event.key === ']') {
        event.preventDefault();
        history.goForward();
      }
    };
    const mouse = (event: MouseEvent) => {
      if (event.button === 3 || event.button === 4) {
        event.preventDefault();
        (event.button === 3 ? history.goBack : history.goForward)();
      }
    };
    window.addEventListener('keydown', key);
    window.addEventListener('mouseup', mouse);
    return () => {
      unregister();
      window.removeEventListener('keydown', key);
      window.removeEventListener('mouseup', mouse);
    };
  }, [history]);
  // 设置只卸载交互工具；历史控制器保持挂载，返回后可以继续浏览。
  if (props.hidden) {
    return null;
  }
  return (
    <ShellTitlebarTools
      collapsed={props.collapsed}
      shortcuts={props.state.appShortcuts}
      actions={{
        ...props.actions,
        onOpenSettings: () => props.dispatch({ type: 'open-settings' }),
      }}
      history={history}
    />
  );
}
