import styles from './workspace-header.module.css';
import { workbarThreadOf } from './app-flows.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import type { WorkbarOverlayAction, WorkbarSubpage } from '@/app/shell/AppWorkbar.js';
import type { AppState } from './app-state.js';

export function WorkspaceHeader(props: {
  connected: boolean;
  current:
    | (NonNullable<Parameters<typeof workbarThreadOf>[1]> & {
        presentation?: { pinned?: boolean | undefined } | undefined;
      })
    | undefined;
  navigation: {
    state: AppState;
  };
  routeTitle?: string | undefined;
  surfaceOwnsHeading?: boolean | undefined;
  /** 插件页内的配置二级页：工作栏出返回按钮与面包屑。 */
  subpage?: WorkbarSubpage | undefined;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  overlayActions?: readonly WorkbarOverlayAction[] | undefined;
}) {
  const { state } = props.navigation;
  if (
    (state.route === 'plugins' || props.surfaceOwnsHeading === true) &&
    props.subpage === undefined
  ) {
    return props.connected ? null : (
      <div className={styles.disconnected} role="status" data-tauri-drag-region>
        未连接到后台服务
      </div>
    );
  }
  return (
    <AppWorkbar
      route={state.route}
      {...(props.routeTitle === undefined ? {} : { routeTitle: props.routeTitle })}
      subpage={props.subpage}
      connected={props.connected}
      {...workbarThreadOf(state.route, props.current)}
      {...(state.route === 'transcript' && state.currentSessionId
        ? {
            inspectorOpen: props.inspectorOpen,
            onToggleInspector: props.onToggleInspector,
            ...(props.overlayActions === undefined ? {} : { overlayActions: props.overlayActions }),
          }
        : {})}
    />
  );
}
