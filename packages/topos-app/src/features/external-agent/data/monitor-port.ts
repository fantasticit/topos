import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import { subscribePluginTopic } from '@/platform/host/plugin-topic.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import type { MonitorSnapshot } from '../model/monitor.js';

export function monitorPort(bridge: HostBridge, workspaceId?: string): Partial<ExternalAgentPort> {
  let connected = true;
  void bridge.closed?.then(() => {
    connected = false;
  });
  const scope = workspaceId ? { workspaceId } : {};
  return {
    watchCatalog: (changed: () => void) => watchMonitorTopic(bridge, undefined, changed),

    async setIncrementalContext(enabled) {
      await callPluginControl(bridge, 'external-agent.incremental-context', { enabled });
    },
    ...(workspaceId ? { scopeId: workspaceId } : {}),
    connected: () => connected,
    async inspect(sessionId, taskId) {
      return (await callPluginControl(bridge, 'external-agent.inspect', {
        ...scope,
        sessionId,
        taskId,
      })) as ExternalTaskView;
    },
    async monitor(query = {}) {
      if (!workspaceId) {
        throw new Error('请先选择工作区。');
      }
      const result = (await callPluginControl(bridge, 'external-agent.monitor', {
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
      return watchMonitorTopic(bridge, workspaceId, changed, disconnected);
    },
    async setContextPolicy(policy) {
      await callPluginControl(bridge, 'external-agent.context-policy', { policy });
    },
    async pauseHandoffs(sessionId, taskId, paused) {
      await callPluginControl(bridge, 'external-agent.handoffs-pause', {
        ...scope,
        sessionId,
        taskId,
        paused,
      });
    },
    async pauseContinuation(sessionId, taskId, paused) {
      await callPluginControl(bridge, 'external-agent.continuation-pause', {
        ...scope,
        sessionId,
        taskId,
        paused,
      });
    },
    async resumePending(sessionId, taskId, instructionId) {
      await callPluginControl(bridge, 'external-agent.resume-pending', {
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
  bridge: HostBridge,
  workspaceId: string | undefined,
  changed: () => void,
  disconnected: () => void = () => undefined,
): () => void {
  let active = true;
  let close = (): void => undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryDelayMs = 1_000;
  const schedule = (): void => {
    if (!active || retry !== undefined) {
      return;
    }
    const delay = retryDelayMs;
    retryDelayMs = Math.min(retryDelayMs * 2, 30_000);
    retry = setTimeout(() => {
      retry = undefined;
      open();
    }, delay);
  };
  const open = (): void => {
    void subscribePluginTopic(bridge, {
      topic: 'external-agent.monitor.changed',
      listener: ({ payload }) => {
        const changedWorkspace = monitorWorkspaceOf(payload);
        if (
          active &&
          changedWorkspace !== undefined &&
          (workspaceId === undefined || changedWorkspace === workspaceId)
        ) {
          changed();
        }
      },
    }).then(
      (subscription) => {
        if (!active) {
          subscription.close();
          return;
        }
        close = () => subscription.close();
        retryDelayMs = 1_000;
        // 订阅打开后再补读一次，覆盖初始快照与订阅建立之间的变化窗口。
        changed();
        void subscription.closed.then(() => {
          if (active) {
            close = () => undefined;
            schedule();
          }
        });
      },
      () => schedule(),
    );
  };
  void bridge.closed?.then(() => {
    if (!active) {
      return;
    }
    active = false;
    if (retry !== undefined) {
      clearTimeout(retry);
    }
    close();
    close = () => undefined;
    disconnected();
  });
  open();
  return () => {
    active = false;
    if (retry !== undefined) {
      clearTimeout(retry);
    }
    close();
  };
}
