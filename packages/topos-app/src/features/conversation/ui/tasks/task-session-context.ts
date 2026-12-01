import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import type { TaskRef } from '../../model/history-actions.js';
import type { UiSession } from '../../model/session.js';
import type { RuntimeTaskControlPort } from '../../model/task-runtime-controls.js';
import type { GuiRow } from '../../model/transcript/transcript-types.js';
import { useTaskRuntime } from './TaskRuntime.js';
export interface TaskSessionPort {
  ref: TaskRef;
  rows: readonly GuiRow[];
  modelProfileId: string | null;
  sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access';
  phase: string;
  sessions: readonly UiSession[];
  runtimeControls?: RuntimeTaskControlPort | undefined;
  replace(envelope: AgentEnvelope, rows: readonly GuiRow[]): void;
}
export const TaskSessionContext = createContext<TaskSessionPort | undefined>(undefined);
export function useTaskSession() {
  return useContext(TaskSessionContext);
}
export function useTaskRequest(scope: 'session' | 'connection' = 'session') {
  const runtime = useTaskRuntime();
  const session = useTaskSession();
  const { bridge } = runtime;
  const workspaceId = scope === 'session' ? session?.ref.workspaceId : undefined;
  const sessionId = scope === 'session' ? session?.ref.sessionId : undefined;
  const owner = useRef({ bridge, workspaceId, sessionId, alive: true, generation: 0 });
  if (
    owner.current.bridge !== bridge ||
    owner.current.workspaceId !== workspaceId ||
    owner.current.sessionId !== sessionId
  ) {
    owner.current = {
      bridge,
      workspaceId,
      sessionId,
      alive: true,
      generation: owner.current.generation + 1,
    };
  }
  const generation = owner.current.generation;
  useEffect(() => {
    owner.current.alive = true;
    return () => {
      owner.current.alive = false;
    };
  }, []);
  const call = useCallback(
    (method: string, params?: Record<string, unknown>) =>
      bridge
        ? bridge.call(method, params)
        : Promise.reject(new Error('后台服务尚未连接，请恢复连接后重试。')),
    [bridge],
  );
  const active = useCallback(
    () =>
      owner.current.alive &&
      owner.current.generation === generation &&
      owner.current.bridge === bridge &&
      owner.current.workspaceId === workspaceId &&
      owner.current.sessionId === sessionId,
    [bridge, workspaceId, sessionId, generation],
  );
  return { runtime, session, call, active };
}
