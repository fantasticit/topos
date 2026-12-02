/**
 * 本插件界面取数的口子：一律经平台的 `control.call` 调**本插件自己**的 control，经平台的
 * `process-grants.authorize` 申请进程授权。界面不认识宿主、不认识别的插件。
 *
 * **授权入口授权的是列模型与检查真正用到的那一份请求**（S0 根因修复）：列模型与可用性检查经
 * 检查请求（主目录、不联网）起进程，没授权它时宿主拒绝启动，列模型按「未授权不显示」交回空表，
 * 模型下拉一行引擎都没有。引擎会话执行走用户运行时的进程监督口，宿主不按请求核对，所以清单
 * 不再声明运行请求，授权入口也只申请这一份。
 */
import { CHATGPT_CODEX_EXECUTABLE } from '../../codex-program.js';
import type { AgentAvailability } from '../../check.js';
import type { AgentProfile } from '../../ports.js';

export interface SurfaceControlClient {
  call?(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** 检查请求（列模型与可用性检查），与清单 `runtime.nativeCapabilities` 一致。 */
export const LOCAL_ENGINES_CHECK_REQUEST_ID = 'local-engines-check';

export type EngineProgram = Pick<AgentProfile, 'id' | 'provider' | 'command'>;

export interface LocalEnginesGrantPort {
  check(id: string): Promise<AgentAvailability>;
  /** 平台没交进程授权口时缺席。 */
  readonly authorize?: (profile: EngineProgram) => Promise<boolean>;
}

export function createLocalEnginesGrantPort(client: SurfaceControlClient): LocalEnginesGrantPort {
  const platformCall = client.call?.bind(client);
  return {
    async check(id) {
      return (await client.callControl('local-engines.check', { id })) as AgentAvailability;
    },
    ...(platformCall === undefined
      ? {}
      : { authorize: (profile: EngineProgram) => authorizeProgram(platformCall, profile) }),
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
