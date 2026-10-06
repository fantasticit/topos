import type { HostBridge } from '@/platform/host/host-bridge.js';
import { callPluginControl } from '@/platform/host/plugin-control.js';
import { monitorPort } from './monitor-port.js';
import type { ContextPolicy } from '../model/monitor.js';
import type {
  ExternalAgentPort,
  ExternalAgentCatalog,
  ExternalCheck,
  ExternalProfile,
  Availability,
  ExternalBinding,
  ExternalTaskView,
  ExternalLog,
  ExternalDiff,
} from '../model/types.js';

export function createExternalAgentPort(
  bridge: HostBridge | undefined,
  workspaceId?: string,
): ExternalAgentPort | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  const scope = workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
  return {
    ...monitorPort(bridge, workspaceId),
    ...(bridge.subscribe === undefined
      ? {}
      : {
          watch(sessionId: string, changed: () => void) {
            return bridge.subscribe((envelope) => {
              if (envelope.type === 'external-monitor' && envelope.workspaceId === workspaceId) {
                changed();
                return;
              }
              if (!('sessionId' in envelope) || envelope.sessionId !== sessionId) {
                return;
              }
              if (envelope.type === 'queue' || envelope.type === 'status') {
                changed();
              }
              if (envelope.type === 'frame' && !envelope.replay) {
                const frame = envelope.frame as { kind?: string; event?: { type?: string } } | null;
                if (frame?.kind === 'event' && frame.event?.type === 'work.delta') {
                  changed();
                }
              }
            });
          },
        }),
    list: () => readCatalog(bridge),
    async upsert(profile) {
      await callPluginControl(bridge, 'external-agent.upsert', { profile });
    },
    async remove(id) {
      await callPluginControl(bridge, 'external-agent.remove', { id });
    },
    async check(id) {
      return (await callPluginControl(bridge, 'external-agent.check', { id })) as Availability;
    },
    async binding(sessionId) {
      return (await callPluginControl(bridge, 'external-agent.binding', {
        ...scope,
        sessionId,
      })) as ExternalBinding | null;
    },
    async tasks(sessionId) {
      return (await callPluginControl(bridge, 'external-agent.tasks', {
        ...scope,
        sessionId,
      })) as ExternalTaskView[];
    },
    async input(sessionId, taskId, instructionId) {
      return (await callPluginControl(bridge, 'external-agent.input', {
        ...scope,
        sessionId,
        taskId,
        instructionId,
      })) as string;
    },
    async logs(sessionId, taskId, after = 0) {
      return (await callPluginControl(bridge, 'external-agent.logs', {
        ...scope,
        sessionId,
        taskId,
        after,
      })) as ExternalLog[];
    },
    async diff(sessionId, taskId, targetBranch) {
      return (await callPluginControl(bridge, 'external-agent.diff', {
        ...scope,
        sessionId,
        taskId,
        ...(targetBranch === undefined ? {} : { targetBranch }),
      })) as ExternalDiff;
    },
    async merge(sessionId, taskId, fingerprint, targetBranch) {
      return (await callPluginControl(bridge, 'external-agent.merge', {
        ...scope,
        sessionId,
        taskId,
        fingerprint,
        ...(targetBranch === undefined ? {} : { targetBranch }),
      })) as { conflict: boolean };
    },
    async cancel(sessionId, taskId) {
      await callPluginControl(bridge, 'external-agent.cancel', { ...scope, sessionId, taskId });
    },
  };
}

async function readCatalog(bridge: HostBridge): Promise<ExternalAgentCatalog> {
  const result = (await callPluginControl(bridge, 'external-agent.list')) as {
    profiles?: unknown;
    checks?: unknown;
    continuation?: ContextPolicy;
    incrementalContext?: boolean;
  };
  if (!Array.isArray(result?.profiles)) {
    throw new Error('Agent 运行时配置响应无效，请检查后台服务版本后重试。');
  }
  return {
    profiles: result.profiles as ExternalProfile[],
    checks: Array.isArray(result.checks) ? (result.checks as ExternalCheck[]) : [],
    ...(result.continuation ? { continuation: result.continuation } : {}),
    ...(typeof result.incrementalContext === 'boolean'
      ? { incrementalContext: result.incrementalContext }
      : {}),
  };
}
