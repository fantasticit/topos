import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import type { MonitorSnapshot } from '../model/monitor.js';

export function monitorPort(bridge: HostBridge, workspaceId?: string): Partial<ExternalAgentPort> {
  let connected = true;
  void bridge.closed?.then(() => {
    connected = false;
  });
  const scope = workspaceId ? { workspaceId } : {};
  const call = bridge.call.bind(bridge);
  return {
    ...(bridge.subscribe
      ? {
          watchCatalog: (changed: () => void) =>
            bridge.subscribe((event) => {
              if (event.type === 'external-monitor') {
                changed();
              }
            }),
        }
      : {}),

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
      const result = (await call('external-agent.monitor', {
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
      let active = true;
      const unsubscribe = bridge.subscribe((event) => {
        if (event.type === 'external-monitor' && event.workspaceId === workspaceId) {
          changed();
        }
      });
      void bridge.closed?.then(() => {
        if (active) {
          disconnected();
        }
      });
      return () => {
        active = false;
        unsubscribe();
      };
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
