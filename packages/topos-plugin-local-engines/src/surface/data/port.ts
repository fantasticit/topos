/**
 * 本插件界面取数的口子：一律经平台的 `control.call` 调**本插件自己**的 control、经 `topic.subscribe`
 * 订本插件声明的主题、经平台的 `process-grants.authorize` 申请进程授权。界面不认识宿主、不认识
 * 别的插件。
 *
 * **授权入口授权的是列模型与检查真正用到的那一份请求**（S0 根因修复）：列模型与可用性检查经
 * 检查请求（主目录、不联网）起进程，没授权它时宿主拒绝启动，列模型按「未授权不显示」交回空表，
 * 模型下拉一行引擎都没有。引擎会话执行走用户运行时的进程监督口，宿主不按请求核对，所以清单
 * 不再声明运行请求，授权入口也只申请这一份。
 */
import { CHATGPT_CODEX_EXECUTABLE } from '../../codex-program.js';
import type {
  Availability,
  ExternalAgentCatalog,
  ExternalCheck,
  ExternalLog,
  ExternalProfile,
  ExternalTaskView,
  LocalEnginesPort,
} from '../model/types.js';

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
/** 本插件的任务一变就发一次失效（与清单 `declares.topics` 一致）。 */
export const LOCAL_ENGINES_TASKS_TOPIC = 'local-engines.tasks.changed';

export type EngineProgram = Pick<ExternalProfile, 'id' | 'provider' | 'command'>;

export function createLocalEnginesPort(
  client: SurfaceControlClient,
  workspaceId?: string,
): LocalEnginesPort {
  const scope = workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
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
    ...(platformCall === undefined
      ? {}
      : { authorize: (profile: EngineProgram) => authorizeProgram(platformCall, profile) }),
    ...(subscribe === undefined
      ? {}
      : {
          watch: (changed: () => void) =>
            subscribe(LOCAL_ENGINES_TASKS_TOPIC, changed, changed, () => undefined),
        }),
    async inspect(sessionId, taskId) {
      return (await invoke('local-engines.inspect', {
        ...scope,
        sessionId,
        taskId,
      })) as ExternalTaskView;
    },
    async tasks(sessionId) {
      return (await invoke('local-engines.tasks', { ...scope, sessionId })) as ExternalTaskView[];
    },
    async input(sessionId, taskId, instructionId) {
      return (await invoke('local-engines.input', {
        ...scope,
        sessionId,
        taskId,
        instructionId,
      })) as string;
    },
    async logs(sessionId, taskId, after = 0) {
      return (await invoke('local-engines.logs', {
        ...scope,
        sessionId,
        taskId,
        after,
      })) as ExternalLog[];
    },
    async cancel(sessionId, taskId) {
      await invoke('local-engines.cancel', { ...scope, sessionId, taskId });
    },
  };
}

function requestsFor(profile: EngineProgram, command: string) {
  return [{ requestId: LOCAL_ENGINES_CHECK_REQUEST_ID, executableId: profile.provider, command }];
}

async function authorizeProgram(
  platformCall: NonNullable<SurfaceControlClient['call']>,
  profile: EngineProgram,
): Promise<boolean> {
  let result: { authorized?: boolean };
  try {
    result = (await platformCall('process-grants.authorize', {
      requests: requestsFor(profile, profile.command),
    })) as { authorized?: boolean };
  } catch (error) {
    // 系统里找不到 codex 时，退到 ChatGPT 桌面版随包分发的那一份再试一次。
    if (profile.provider !== 'codex' || profile.command !== 'codex') {
      throw error;
    }
    try {
      result = (await platformCall('process-grants.authorize', {
        requests: requestsFor(profile, CHATGPT_CODEX_EXECUTABLE),
      })) as { authorized?: boolean };
    } catch {
      throw error;
    }
  }
  return result.authorized === true;
}

async function readCatalog(client: SurfaceControlClient): Promise<ExternalAgentCatalog> {
  const result = (await client.callControl('local-engines.list', {})) as {
    profiles?: unknown;
    checks?: unknown;
  };
  if (!Array.isArray(result?.profiles)) {
    throw new Error('Agent 运行时配置响应无效，请检查后台服务版本后重试。');
  }
  return {
    profiles: result.profiles as ExternalProfile[],
    checks: Array.isArray(result.checks) ? (result.checks as ExternalCheck[]) : [],
  };
}
