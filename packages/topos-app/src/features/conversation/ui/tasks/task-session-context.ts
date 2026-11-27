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
export function useTaskRequest() {
  const runtime = useTaskRuntime();
  const session = useTaskSession();
  const { bridge } = runtime;
  const workspaceId = session?.ref.workspaceId;
  const sessionId = session?.ref.sessionId;
  const owner = useRef({ bridge, workspaceId, sessionId, alive: true });
  owner.current = { bridge, workspaceId, sessionId, alive: true };
  useEffect(
    () => () => {
      owner.current.alive = false;
    },
    [],
  );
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
      owner.current.bridge === bridge &&
      owner.current.workspaceId === workspaceId &&
      owner.current.sessionId === sessionId,
    [bridge, workspaceId, sessionId],
  );
  return { runtime, session, call, active };
}
