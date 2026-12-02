import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';

export interface TaskRuntime {
  bridge: HostBridge | undefined;
  workspaceId: string;
  workspaces: readonly ListedWorkspace[];
  refresh(): Promise<unknown>;
  open(workspaceId: string, sessionId: string, draft?: string): void;
  create(workspaceId: string, root?: string): Promise<void>;
  select(workspaceId: string): Promise<void>;
  prefill(text: string): void;
  configureModel(): void;
  configureArchive?: (() => void) | undefined;
  modelReady: boolean;
}
const Context = createContext<TaskRuntime | undefined>(undefined);
export function TaskRuntimeProvider(props: TaskRuntime & { children: ReactNode }) {
  const {
    bridge,
    workspaceId,
    workspaces,
    refresh,
    open,
    create,
    select,
    prefill,
    configureModel,
    configureArchive,
    modelReady,
  } = props;
  const value = useMemo(
    () => ({
      bridge,
      workspaceId,
      workspaces,
      refresh,
      open,
      create,
      select,
      prefill,
      configureModel,
      configureArchive,
      modelReady,
    }),
    [
      bridge,
      workspaceId,
      workspaces,
      refresh,
      open,
      create,
      select,
      prefill,
      configureModel,
      configureArchive,
      modelReady,
    ],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}
export function useTaskRuntime(): TaskRuntime {
  return (
    useContext(Context) ?? {
      bridge: undefined,
      workspaceId: '',
      workspaces: [],
      refresh: async () => undefined,
      open: () => undefined,
      create: async () => {
        throw new Error('后台服务尚未连接。');
      },
      select: async () => {
        throw new Error('后台服务尚未连接。');
      },
      prefill: () => undefined,
      configureModel: () => undefined,
      modelReady: false,
    }
  );
}
export function taskCall(runtime: TaskRuntime, method: string, params?: Record<string, unknown>) {
  if (runtime.bridge === undefined) {
    return Promise.reject(new Error('后台服务尚未连接。请恢复连接后重试。'));
  }
  return runtime.bridge.call(method, params);
}
export function taskError(error: unknown): string {
  return error instanceof Error ? error.message : '无法完成当前操作。请检查连接后重试。';
}
