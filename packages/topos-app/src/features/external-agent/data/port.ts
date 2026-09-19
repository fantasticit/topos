import type { HostBridge } from '@/platform/host/host-bridge.js';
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
  const call = bridge.call.bind(bridge);
  const scope = workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
  return {
    ...(bridge.subscribe === undefined
      ? {}
      : {
          watch(sessionId: string, changed: () => void) {
            return bridge.subscribe((envelope) => {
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
    async list(): Promise<ExternalAgentCatalog> {
      const result = (await call('external-agent.list')) as {
        profiles?: unknown;
        checks?: unknown;
      };
      if (!Array.isArray(result?.profiles)) {
        throw new Error('Agent 运行时配置响应无效，请检查后台服务版本后重试。');
      }
      return {
        profiles: result.profiles as ExternalProfile[],
        // 旧版宿主不回这一格。**当成"还没查过"，不当成错误**：档案本身是好的。
        checks: Array.isArray(result.checks) ? (result.checks as ExternalCheck[]) : [],
      };
    },
    async upsert(profile) {
      await call('external-agent.upsert', { profile });
    },
    async remove(id) {
      await call('external-agent.remove', { id });
    },
    async check(id) {
      return (await call('external-agent.check', { id })) as Availability;
    },
    async binding(sessionId) {
      return (await call('external-agent.binding', {
        ...scope,
        sessionId,
      })) as ExternalBinding | null;
    },
    async tasks(sessionId) {
      return (await call('external-agent.tasks', { ...scope, sessionId })) as ExternalTaskView[];
    },
    async input(sessionId, taskId, instructionId) {
      return (await call('external-agent.input', {
        ...scope,
        sessionId,
        taskId,
        instructionId,
      })) as string;
    },
    async logs(sessionId, taskId, after = 0) {
      return (await call('external-agent.logs', {
        ...scope,
        sessionId,
        taskId,
        after,
      })) as ExternalLog[];
    },
    async diff(sessionId, taskId, targetBranch) {
      return (await call('external-agent.diff', {
        ...scope,
        sessionId,
        taskId,
        ...(targetBranch === undefined ? {} : { targetBranch }),
      })) as ExternalDiff;
    },
    async merge(sessionId, taskId, fingerprint, targetBranch) {
      return (await call('external-agent.merge', {
        ...scope,
        sessionId,
        taskId,
        fingerprint,
        ...(targetBranch === undefined ? {} : { targetBranch }),
      })) as { conflict: boolean };
    },
    async cancel(sessionId, taskId) {
      await call('external-agent.cancel', { ...scope, sessionId, taskId });
    },
  };
}
