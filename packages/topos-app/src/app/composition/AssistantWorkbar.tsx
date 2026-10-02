import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { workbarThreadOf } from './app-flows.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import type { WorkbarOverlayAction } from '@/app/shell/AppWorkbar.js';
import { ChannelAssistants } from '@/features/connectors/index.js';
import type { ConnectorPort } from '@/features/connectors/model/index.js';
import type { AppAction, AppState } from './app-state.js';

export function AssistantWorkbar({
  port,
  state,
  dispatch,
  onWorkspace,
  models,
}: {
  models: readonly { id: string; displayName: string }[];
  port: ConnectorPort | undefined;
  state: AppState;
  dispatch: (action: AppAction) => void;
  onWorkspace: (id: string) => void;
}) {
  if (!port || (state.route !== 'assistants' && state.route !== 'transcript')) {
    return null;
  }
  return (
    <ChannelAssistants
      port={port}
      models={models}
      entering={state.route === 'assistants'}
      sessionId={state.currentSessionId ?? ''}
      onWorkspaces={() => dispatch({ type: 'route', route: 'launchpad' })}
      onOpen={(assistant) => {
        onWorkspace(assistant.workspaceId);
        dispatch({ type: 'workspace', workspaceId: assistant.workspaceId });
        dispatch({ type: 'sandbox', sandboxMode: assistant.sandboxMode });
        dispatch({ type: 'select-session', sessionId: assistant.sessionId });
      }}
    />
  );
}

export function WorkspaceHeader(props: {
  connected: boolean;
  current:
    | (NonNullable<Parameters<typeof workbarThreadOf>[1]> & {
        presentation?: { pinned?: boolean | undefined } | undefined;
      })
    | undefined;
  port: ConnectorPort | undefined;
  navigation: {
    state: AppState;
    dispatch: (action: AppAction) => void;
    models: readonly ListedModel[];
  };
  onWorkspace: (id: string) => void;
  routeTitle?: string | undefined;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  overlayActions?: readonly WorkbarOverlayAction[] | undefined;
}) {
  const { state, dispatch } = props.navigation;
  const assistant = state.route === 'transcript' && props.current?.presentation?.pinned;
  const controls = (
    <AssistantWorkbar
      port={props.port}
      models={props.navigation.models.filter(
        (one) => one.available !== false && one.purpose === 'chat',
      )}
      state={state}
      dispatch={dispatch}
      onWorkspace={props.onWorkspace}
    />
  );
  return (
    <>
      <AppWorkbar
        route={state.route}
        {...(props.routeTitle === undefined ? {} : { routeTitle: props.routeTitle })}
        connected={props.connected}
        {...workbarThreadOf(state.route, props.current)}
        {...(assistant ? { leading: controls } : {})}
        {...(state.route === 'transcript' && state.currentSessionId
          ? {
              inspectorOpen: props.inspectorOpen,
              onToggleInspector: props.onToggleInspector,
              ...(props.overlayActions === undefined
                ? {}
                : { overlayActions: props.overlayActions }),
            }
          : {})}
      />
      {state.route === 'transcript' && !assistant && controls}
    </>
  );
}
