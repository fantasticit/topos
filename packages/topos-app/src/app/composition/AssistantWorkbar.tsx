import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { workbarThreadOf } from './app-flows.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { ChannelAssistants } from '@/features/connectors/index.js';
import type { ConnectorPort } from '@/features/connectors/model/connector-port.js';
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
      onWorkspaces={() => dispatch({ type: 'route', route: 'workspaces' })}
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
  current: Parameters<typeof workbarThreadOf>[1];
  port: ConnectorPort | undefined;
  navigation: {
    state: AppState;
    dispatch: (action: AppAction) => void;
    models: readonly ListedModel[];
  };
  onWorkspace: (id: string) => void;
}) {
  const { state, dispatch } = props.navigation;
  return (
    <>
      {!(
        state.route === 'transcript' &&
        state.sessions.find((one) => one.sessionId === state.currentSessionId)?.assistantName
      ) && (
        <AppWorkbar
          route={state.route}
          connected={props.connected}
          {...workbarThreadOf(state.route, props.current)}
        />
      )}
      {state.route === 'transcript' && (
        <AssistantWorkbar
          port={props.port}
          models={props.navigation.models.filter(
            (one) => one.available !== false && one.purpose === 'chat',
          )}
          state={state}
          dispatch={dispatch}
          onWorkspace={props.onWorkspace}
        />
      )}
    </>
  );
}
