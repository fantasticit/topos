import { workbarThreadOf } from './app-flows.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import type { WorkbarOverlayAction } from '@/app/shell/AppWorkbar.js';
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
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  overlayActions?: readonly WorkbarOverlayAction[] | undefined;
}) {
  const { state } = props.navigation;
  return (
    <AppWorkbar
      route={state.route}
      {...(props.routeTitle === undefined ? {} : { routeTitle: props.routeTitle })}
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
