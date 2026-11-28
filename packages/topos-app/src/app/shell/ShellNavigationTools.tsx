import type { ComponentProps } from 'react';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { ShellTitlebarTools } from './ShellTitlebarTools.js';
import { useNavigationHistory, type NavigationLocation } from './use-navigation-history.js';

/** 常驻标题栏持有浏览历史；设置浮层与任务状态更新不重置位置。 */
export function ShellNavigationTools(
  props: Omit<ComponentProps<typeof ShellTitlebarTools>, 'history' | 'shortcuts' | 'actions'> & {
    actions: Omit<ComponentProps<typeof ShellTitlebarTools>['actions'], 'onOpenSettings'>;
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
  );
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
