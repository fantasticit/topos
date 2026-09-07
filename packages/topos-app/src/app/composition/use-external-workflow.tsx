import { useMemo, useState } from 'react';
import {
  createExternalAgentPort,
  useExternalTasks,
  NewEngineSession,
  ExternalTasks,
  type ExternalSelection,
} from '@/features/external-agent/index.js';
import { submitTurn } from '@/features/conversation/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { AppAction, AppState } from './app-state.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import type { LiveAction } from './live-state.js';
import { createLiveSession } from './app-flows.js';

export function useExternalWorkflow(input: {
  bridge: HostBridge | undefined;
  capabilities: readonly { id: string; enabled: boolean }[];
  current: UiSession | undefined;
  sessions: readonly UiSession[];
  onNativeNew: () => void;
  state: AppState;
  workspaces: readonly { id: string; name: string }[];
  dispatch: (action: AppAction) => void;
  dispatchLive: (action: LiveAction) => void;
}) {
  const enabled = input.capabilities.some((item) => item.id === 'external-agent' && item.enabled);
  const available = input.capabilities.some((item) => item.id === 'external-agent');
  const port = useMemo(
    () => createExternalAgentPort(input.bridge, input.state.workspaceId),
    [input.bridge, input.state.workspaceId],
  );
  const [creating, setCreating] = useState(false);
  const [externalEntry, setExternalEntry] = useState(false);
  const details = useExternalTasks(enabled ? port : undefined, input.state.currentSessionId);
  const create = async (engine: ExternalSelection | undefined, text: string) => {
    const id = await createLiveSession(
      input.bridge,
      input.state.workspaceId,
      input.workspaces,
      input.dispatch,
      input.dispatchLive,
      engine,
    );
    if (id === null) {
      throw new Error('会话创建失败，请检查目录与连接后重试。');
    }
    setCreating(false);
    if (engine !== undefined) {
      setExternalEntry(true);
    }
    if (text.trim() && input.bridge !== undefined) {
      try {
        await submitTurn(input.bridge, id, text, input.state.sandboxMode);
      } catch (error) {
        input.dispatchLive({ type: 'error', message: String(error) });
      }
    }
  };
  return {
    port: available ? port : undefined,
    ...details,
    binding:
      details.binding ??
      (input.current?.engine
        ? { ...input.current.engine, sessionId: input.current.sessionId }
        : null),
    taskCards:
      port && input.state.currentSessionId ? (
        <ExternalTasks
          port={port}
          tasks={details.tasks}
          sessionId={input.state.currentSessionId}
          onOpen={(sessionId) => input.dispatch({ type: 'select-session', sessionId })}
        />
      ) : null,
    externalEntry: externalEntry || input.sessions.some((session) => session.engine !== undefined),
    start: enabled ? () => setCreating(true) : input.onNativeNew,
    chooseExternal:
      port && enabled
        ? () => {
            setExternalEntry(true);
            setCreating(true);
          }
        : undefined,
    dialog: creating ? (
      <NewEngineSession
        port={enabled ? port : undefined}
        onCancel={() => setCreating(false)}
        onCreate={create}
      />
    ) : null,
  };
}
