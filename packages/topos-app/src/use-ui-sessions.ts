import { useMemo, useRef } from 'react';
import type { AppAction, AppState } from './app-state.js';
import type { HostBridge } from './host-bridge.js';
import type { LiveAction, LiveState } from './live-state.js';
import { ensureWorkspace, startSession } from './host-commands.js';
import { createUiSessions } from './ui-sessions.js';

export function useUiSessions(
  bridge: HostBridge | undefined,
  state: AppState,
  live: LiveState,
  dispatch: (action: AppAction) => void,
  dispatchLive: (action: LiveAction) => void,
) {
  const latest = useRef({ state, live, dispatch, dispatchLive });
  latest.current = { state, live, dispatch, dispatchLive };
  return useMemo(
    () =>
      bridge === undefined
        ? undefined
        : createUiSessions({
            current() {
              const { state, live } = latest.current;
              return {
                workspaceId: state.workspaceId,
                sessionId: state.currentSessionId ?? '',
                phase:
                  live.sessions.find((session) => session.sessionId === state.currentSessionId)
                    ?.phase ?? 'idle',
              };
            },
            async create(workspaceId) {
              const { live, dispatchLive } = latest.current;
              const workspace = await ensureWorkspace(bridge, workspaceId, live.workspaces);
              const session = await startSession(bridge, workspace.id);
              dispatchLive({ type: 'put-session', session });
              dispatchLive({
                type: 'hydrate',
                workspaces: live.workspaces.some((one) => one.id === workspace.id)
                  ? live.workspaces
                  : [...live.workspaces, workspace],
              });
              return { workspaceId: workspace.id, sessionId: session.sessionId };
            },
            adopt(session) {
              latest.current.dispatch({ type: 'begin', ...session });
            },
          }),
    [bridge],
  );
}
