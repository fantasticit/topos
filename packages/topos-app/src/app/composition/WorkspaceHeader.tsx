import type { PluginSessionPresentation } from '@topos/plugin-contract';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { SessionIdentityHeader } from './SessionIdentityHeader.js';
import type { ComponentProps } from 'react';
import styles from './workspace-header.module.css';
import { workbarThreadOf } from './app-flows.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import type { WorkbarOverlayAction, WorkbarSubpage } from '@/app/shell/AppWorkbar.js';
import type { AppState } from './app-state.js';

export function WorkspaceHeader(props: {
  connected: boolean;
  identityHost?:
    | Omit<ComponentProps<typeof SessionIdentityHeader>, 'identity' | 'workspaceId' | 'sessionId'>
    | undefined;
  current:
    | {
        sessionId: string;
        workspaceId?: string | undefined;
        preview?: string | undefined;
        presentation?: PluginSessionPresentation | undefined;
      }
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
      hideTaskTools={Boolean(props.current?.presentation?.identity)}
      leading={
        state.route === 'transcript' &&
        props.current?.presentation?.identity &&
        props.identityHost ? (
          <SessionIdentityHeader
            key={props.current.sessionId}
            {...props.identityHost}
            workspaceId={props.current.workspaceId ?? state.workspaceId}
            sessionId={props.current.sessionId}
            identity={props.current.presentation.identity}
          />
        ) : undefined
      }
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

export function identityProps(
  catalog: readonly PluginCatalogRow[],
  bridge: HostBridge | undefined,
  appearance: AppearancePlatformPort | undefined,
) {
  return { identityHost: { catalog, bridge, appearance } };
}
