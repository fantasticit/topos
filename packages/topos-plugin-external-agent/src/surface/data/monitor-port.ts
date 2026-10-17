/** 平台给本插件界面的那几样（`@topos/plugin-ui-api` 客户端的子集）：调自己的 control、订自己的主题。 */
export interface SurfaceControlClient {
  call?(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  subscribe(
    topic: string,
    onMessage: (message: { readonly seq: number; readonly payload: unknown }) => void,
    onResync: () => void,
    onError?: (error: Error) => void,
  ): () => void;
}

/** 本插件监控主题：任务一变即发一次「某个工作区变了」。 */
export const MONITOR_TOPIC = 'external-agent.monitor.changed';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import type { MonitorSnapshot } from '../model/monitor.js';

export function monitorPort(
  client: SurfaceControlClient,
  workspaceId?: string,
): Partial<ExternalAgentPort> {
  const callPluginControl = (
    _client: SurfaceControlClient,
    method: string,
    params: Readonly<Record<string, unknown>> = {},
  ) => client.callControl(method, params);
  const scope = workspaceId ? { workspaceId } : {};
  return {
    watchCatalog: (changed: () => void) => watchMonitorTopic(client, undefined, changed),

    async setIncrementalContext(enabled) {
      await callPluginControl(client, 'external-agent.incremental-context', { enabled });
    },
    ...(workspaceId ? { scopeId: workspaceId } : {}),
    connected: () => true,
    async inspect(sessionId, taskId) {
      return (await callPluginControl(client, 'external-agent.inspect', {
        ...scope,
        sessionId,
        taskId,
      })) as ExternalTaskView;
    },
    async monitor(query = {}) {
      if (!workspaceId) {
        throw new Error('请先选择工作区。');
      }
      const result = (await callPluginControl(client, 'external-agent.monitor', {
        ...scope,
        ...query,
      })) as MonitorSnapshot;
      if (
        !result ||
        typeof result.epoch !== 'string' ||
        !Number.isSafeInteger(result.version) ||
        !Array.isArray(result.items) ||
        result.items.some((row) => row.workspaceId !== workspaceId)
      ) {
        throw new Error('监控数据无效，请刷新后重试。');
      }
      return result;
    },
    watchWorkspace(changed, disconnected) {
      return watchMonitorTopic(client, workspaceId, changed, disconnected);
    },
    async setContextPolicy(policy) {
      await callPluginControl(client, 'external-agent.context-policy', { policy });
    },
    async pauseHandoffs(sessionId, taskId, paused) {
      await callPluginControl(client, 'external-agent.handoffs-pause', {
        ...scope,
        sessionId,
        taskId,
        paused,
      });
    },
    async pauseContinuation(sessionId, taskId, paused) {
      await callPluginControl(client, 'external-agent.continuation-pause', {
        ...scope,
        sessionId,
        taskId,
        paused,
      });
    },
    async resumePending(sessionId, taskId, instructionId) {
      await callPluginControl(client, 'external-agent.resume-pending', {
        ...scope,
        sessionId,
        taskId,
        instructionId,
        confirmed: true,
      });
    },
  };
}

function monitorWorkspaceOf(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return undefined;
  }
  const record = payload as Readonly<Record<string, unknown>>;
  return typeof record.epoch === 'string' &&
    typeof record.workspaceId === 'string' &&
    typeof record.version === 'number' &&
    Number.isSafeInteger(record.version) &&
    record.version >= 0
    ? record.workspaceId
    : undefined;
}

function watchMonitorTopic(
  client: SurfaceControlClient,
  workspaceId: string | undefined,
  changed: () => void,
  disconnected: () => void = () => undefined,
): () => void {
  let active = true;
  const stop = client.subscribe(
    MONITOR_TOPIC,
    ({ payload }) => {
      const changedWorkspace = monitorWorkspaceOf(payload);
      if (
        active &&
        changedWorkspace !== undefined &&
        (workspaceId === undefined || changedWorkspace === workspaceId)
      ) {
        changed();
      }
    },
    // 中间可能丢了事件：整份重读一次。
    () => {
      if (active) {
        changed();
      }
    },
    () => {
      if (active) {
        disconnected();
      }
    },
  );
  // 订阅打开后再补读一次，覆盖初始快照与订阅建立之间的变化窗口。
  changed();
  return () => {
    active = false;
    stop();
  };
}
