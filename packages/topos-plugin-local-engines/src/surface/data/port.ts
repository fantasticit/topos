/**
 * 本插件界面取数的口子：一律经平台的 `control.call` 调**本插件自己**的 control、经 `topic.subscribe`
 * 订本插件声明的主题、经平台的 `process-grants.authorize` / `process-grants.revoke` 申请与撤销进程
 * 授权。界面不认识宿主、不认识别的插件。
 *
 * **「使用本机账号」一次授权两份请求**（切片 B，裁决 D-B3）：检查请求（列模型与可用性检查，主目录、
 * 不联网）与登录请求（代跑登录，联网）。之后点「登录」时平台看到两份都已授权，不再弹窗。
 */
import { SESSION_ENGINE_PERMISSIONS } from '@topos/plugin-contract';

import { grantCommandsOf } from '../../codex-program.js';
import type {
  Availability,
  EngineProgram,
  ExternalAgentCatalog,
  ExternalCheck,
  ExternalProfile,
  LocalEnginesPort,
  LoginProgress,
  SessionEnginePermission,
  UsageLimit,
} from '../model/types.js';

export type { EngineProgram } from '../model/types.js';

export interface SurfaceControlClient {
  call?(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  subscribe?(
    topic: string,
    onMessage: (message: { readonly seq: number; readonly payload: unknown }) => void,
    onResync: () => void,
    onError?: (error: Error) => void,
  ): () => void;
}

/** 检查请求（列模型与可用性检查），与清单 `runtime.nativeCapabilities` 一致。 */
export const LOCAL_ENGINES_CHECK_REQUEST_ID = 'local-engines-check';
/** 登录请求（代跑登录），与清单 `runtime.nativeCapabilities` 一致。 */
export const LOCAL_ENGINES_LOGIN_REQUEST_ID = 'local-engines-login';
/** 本插件的任务一变就发一次失效（与清单 `declares.topics` 一致）。 */
export const LOCAL_ENGINES_TASKS_TOPIC = 'local-engines.tasks.changed';

const GRANT_REQUESTS = [LOCAL_ENGINES_CHECK_REQUEST_ID, LOCAL_ENGINES_LOGIN_REQUEST_ID] as const;

export function createLocalEnginesPort(
  client: SurfaceControlClient,
  workspaceId?: string,
): LocalEnginesPort {
  const invoke = (method: string, params: Readonly<Record<string, unknown>> = {}) =>
    client.callControl(method, params);
  const platformCall = client.call?.bind(client);
  const subscribe = client.subscribe?.bind(client);
  return {
    ...(workspaceId === undefined ? {} : { scopeId: workspaceId }),
    list: () => readCatalog(client),
    async check(id) {
      return (await invoke('local-engines.check', { id })) as Availability;
    },
    async login(id, action) {
      return (await invoke(`local-engines.login.${action}`, { id })) as LoginProgress;
    },
    usageLimit: async (engineId) =>
      usageLimitOf(await invoke('local-engines.usage-limit', { engineId }).catch(() => null)),
    setDefaultPermission: (level) => writeDefaultPermission(client, level),
    ...(platformCall === undefined
      ? {}
      : {
          authorize: (profiles: readonly EngineProgram[]) =>
            authorizePrograms(platformCall, profiles),
          async revoke(profile: EngineProgram) {
            await platformCall('process-grants.revoke', {
              requests: GRANT_REQUESTS.map((requestId) => ({
                requestId,
                executableId: profile.provider,
              })),
            });
          },
          async openGuide(url: string) {
            await platformCall('external.open', { url });
          },
        }),
    ...(subscribe === undefined
      ? {}
      : {
          watch: (changed: () => void) =>
            subscribe(LOCAL_ENGINES_TASKS_TOPIC, changed, changed, () => undefined),
        }),
  };
}

function requestsFor(profile: EngineProgram, command: string) {
  return GRANT_REQUESTS.map((requestId) => ({
    requestId,
    executableId: profile.provider,
    command,
  }));
}

async function ask(
  platformCall: NonNullable<SurfaceControlClient['call']>,
  requests: readonly ReturnType<typeof requestsFor>[number][],
): Promise<boolean> {
  const result = (await platformCall('process-grants.authorize', { requests })) as {
    authorized?: boolean;
  };
  return result.authorized === true;
}

/**
 * 几款一次申请（一次弹窗）。找不到程序时一次申请会整体失败：一款时按 `grantCommandsOf` 的退路
 * 再试；几款时退回逐款申请（各自带退路）。都失败时交回第一次的错误。
 */
async function authorizePrograms(
  platformCall: NonNullable<SurfaceControlClient['call']>,
  profiles: readonly EngineProgram[],
): Promise<boolean> {
  const first = profiles.flatMap((profile) =>
    requestsFor(profile, grantCommandsOf(profile.provider, profile.command)[0]!),
  );
  try {
    return await ask(platformCall, first);
  } catch (error) {
    if (profiles.length === 1) {
      const [, ...fallbacks] = grantCommandsOf(profiles[0]!.provider, profiles[0]!.command);
      return authorizeFallback(platformCall, profiles[0]!, fallbacks, error);
    }
    let granted = true;
    for (const profile of profiles) {
      granted = (await authorizePrograms(platformCall, [profile])) && granted;
    }
    return granted;
  }
}

async function authorizeFallback(
  platformCall: NonNullable<SurfaceControlClient['call']>,
  profile: EngineProgram,
  commands: readonly string[],
  error: unknown,
): Promise<boolean> {
  for (const command of commands) {
    try {
      return await ask(platformCall, requestsFor(profile, command));
    } catch {
      // 继续下一个退路。
    }
  }
  throw error;
}

/** 形状不认识即当作没有（读不到不冒充上限）。 */
function usageLimitOf(result: unknown): UsageLimit | undefined {
  const limit = (result as { limit?: unknown } | null)?.limit;
  if (typeof limit !== 'object' || limit === null) {
    return undefined;
  }
  const { recordedAt, resetsAt } = limit as Record<string, unknown>;
  if (typeof recordedAt !== 'number') {
    return undefined;
  }
  return { recordedAt, ...(typeof resetsAt === 'number' ? { resetsAt } : {}) };
}

async function readCatalog(client: SurfaceControlClient): Promise<ExternalAgentCatalog> {
  const result = (await client.callControl('local-engines.list', {})) as {
    profiles?: unknown;
    checks?: unknown;
    defaultPermission?: unknown;
  };
  if (!Array.isArray(result?.profiles)) {
    throw new Error('无法读取本机编程助手的状态。请重新打开设置；如仍失败，请重启梅莉。');
  }
  const level = permissionOf(result.defaultPermission);
  return {
    profiles: result.profiles as ExternalProfile[],
    checks: Array.isArray(result.checks) ? (result.checks as ExternalCheck[]) : [],
    ...(level === undefined ? {} : { defaultPermission: level }),
  };
}

function permissionOf(value: unknown): SessionEnginePermission | undefined {
  return (SESSION_ENGINE_PERMISSIONS as readonly unknown[]).includes(value)
    ? (value as SessionEnginePermission)
    : undefined;
}

async function writeDefaultPermission(
  client: SurfaceControlClient,
  level: SessionEnginePermission,
): Promise<SessionEnginePermission> {
  const result = (await client.callControl('local-engines.default-permission.set', { level })) as {
    defaultPermission?: unknown;
  } | null;
  const saved = permissionOf(result?.defaultPermission);
  if (saved === undefined) {
    throw new Error('默认权限未保存。');
  }
  return saved;
}
