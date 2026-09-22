import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import { workbarThreadOf } from './app-flows.js';
import { AppWorkbar } from '@/app/shell/AppWorkbar.js';
import { ChannelAssistants } from '@/features/connectors/index.js';
import type { ConnectorPort } from '@/features/connectors/model/index.js';
import type { AppAction, AppState } from './app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { createWorkspaceBrowserPort } from '@/features/workspaces/data/index.js';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';

const WorkspaceFileBrowser = lazy(() =>
  import('@/features/workspaces/index.js').then(({ WorkspaceFileBrowser }) => ({
    default: WorkspaceFileBrowser,
  })),
);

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
    (NonNullable<Parameters<typeof workbarThreadOf>[1]> & { assistantName?: string }) | undefined;
  port: ConnectorPort | undefined;
  navigation: {
    state: AppState;
    dispatch: (action: AppAction) => void;
    models: readonly ListedModel[];
  };
  onWorkspace: (id: string) => void;
  bridge: HostBridge | undefined;
}) {
  const { state, dispatch } = props.navigation;
  const [filesOpen, setFilesOpen] = useState(false);
  const browser = useMemo(
    () => (props.bridge ? createWorkspaceBrowserPort(props.bridge) : undefined),
    [props.bridge],
  );
  useEffect(() => setFilesOpen(false), [state.currentSessionId, state.workspaceId, state.route]);
  const assistant = state.route === 'transcript' && props.current?.assistantName;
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
        connected={props.connected}
        {...workbarThreadOf(state.route, props.current)}
        {...(assistant ? { leading: controls } : {})}
        {...(state.workspaceId && state.currentSessionId
          ? { onOpenFiles: () => setFilesOpen((open) => !open) }
          : {})}
      />
      {state.route === 'transcript' && !assistant && controls}
      {filesOpen && state.route === 'transcript' && state.workspaceId ? (
        <Suspense fallback={null}>
          <WorkspaceFileBrowser
            browser={browser}
            workspaceId={state.workspaceId}
            onClose={() => setFilesOpen(false)}
          />
        </Suspense>
      ) : null}
    </>
  );
}
