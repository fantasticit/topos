/**
 * 本插件界面取数的那一个口子：一律经平台的 `control.call` 调**本插件自己**的 control、经
 * `topic.subscribe` 订本插件声明的主题（design §23.15）。界面不认识宿主、不认识别的插件。
 */
import { monitorPort, type SurfaceControlClient } from './monitor-port.js';
import { CHATGPT_CODEX_EXECUTABLE } from '../../codex-program.js';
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

export type { SurfaceControlClient } from './monitor-port.js';

export function createExternalAgentPort(
  client: SurfaceControlClient,
  workspaceId?: string,
): ExternalAgentPort {
  const scope = workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
  const invoke = (method: string, params: Readonly<Record<string, unknown>> = {}) =>
    client.callControl(method, params);
  const monitor = monitorPort(client, workspaceId);
  const platformCall = client.call?.bind(client);
  return {
    ...monitor,
    // 任务一变，本插件的监控主题就发一次失效；会话里的那几块界面据它重读。
    watch: (_sessionId: string, changed: () => void) =>
      monitor.watchWorkspace?.(changed, () => undefined) ?? (() => undefined),
    list: () => readCatalog(client),
    async upsert(profile) {
      await invoke('external-agent.upsert', { profile });
    },
    async remove(id) {
      await invoke('external-agent.remove', { id });
    },
    async check(id) {
      return (await invoke('external-agent.check', { id })) as Availability;
    },
    ...(platformCall === undefined
      ? {}
      : {
          authorize: (profile: ExternalProfile, purpose: 'check' | 'run' | 'both') =>
            authorizeProgram(platformCall, profile, purpose),
        }),
    async binding(sessionId) {
      return (await invoke('external-agent.binding', {
        ...scope,
        sessionId,
      })) as ExternalBinding | null;
    },
    async tasks(sessionId) {
      return (await invoke('external-agent.tasks', { ...scope, sessionId })) as ExternalTaskView[];
    },
    async input(sessionId, taskId, instructionId) {
      return (await invoke('external-agent.input', {
        ...scope,
        sessionId,
        taskId,
        instructionId,
      })) as string;
    },
    async logs(sessionId, taskId, after = 0) {
      return (await invoke('external-agent.logs', {
        ...scope,
        sessionId,
        taskId,
        after,
      })) as ExternalLog[];
    },
    async diff(sessionId, taskId, targetBranch) {
      return (await invoke('external-agent.diff', {
        ...scope,
        sessionId,
        taskId,
        ...(targetBranch === undefined ? {} : { targetBranch }),
      })) as ExternalDiff;
    },
    async merge(sessionId, taskId, fingerprint, targetBranch) {
      return (await invoke('external-agent.merge', {
        ...scope,
        sessionId,
        taskId,
        fingerprint,
        ...(targetBranch === undefined ? {} : { targetBranch }),
      })) as { conflict: boolean };
    },
    async cancel(sessionId, taskId) {
      await invoke('external-agent.cancel', { ...scope, sessionId, taskId });
    },
  };
}

async function authorizeProgram(
  platformCall: NonNullable<SurfaceControlClient['call']>,
  profile: ExternalProfile,
  purpose: 'check' | 'run' | 'both',
): Promise<boolean> {
  const requestsFor = (command: string) => [
    ...(purpose === 'run'
      ? []
      : [{ requestId: 'external-profile-check', executableId: profile.provider, command }]),
    ...(purpose === 'check'
      ? []
      : [
          { requestId: 'external-task-runtime', executableId: profile.provider, command },
          { requestId: 'external-task-runtime', executableId: 'git', command: 'git' },
        ]),
  ];
  let result: { authorized?: boolean };
  try {
    result = (await platformCall('process-grants.authorize', {
      requests: requestsFor(profile.command),
    })) as { authorized?: boolean };
  } catch (error) {
    if (profile.provider !== 'codex' || profile.command !== 'codex') {
      throw error;
    }
    try {
      result = (await platformCall('process-grants.authorize', {
        requests: requestsFor(CHATGPT_CODEX_EXECUTABLE),
      })) as { authorized?: boolean };
    } catch {
      throw error;
    }
  }
  return result.authorized === true;
}

async function readCatalog(client: SurfaceControlClient): Promise<ExternalAgentCatalog> {
  const result = (await client.callControl('external-agent.list', {})) as {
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
