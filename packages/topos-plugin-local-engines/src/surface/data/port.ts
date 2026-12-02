/**
 * 本插件界面取数的口子：一律经平台的 `control.call` 调**本插件自己**的 control，经平台的
 * `process-grants.authorize` 申请进程授权。界面不认识宿主、不认识别的插件。
 *
 * **授权入口一次确认检查与运行两份请求**（S0 根因修复）：列模型走检查请求（主目录、不联网），
 * 执行走运行请求。只授权运行时宿主拒绝检查请求的启动，列模型按「未授权不显示」裁决交回空表，
 * 模型下拉里于是一行引擎都没有。授权入口只给一种：两份一起确认。
 */
import { CHATGPT_CODEX_EXECUTABLE } from '../../codex-program.js';
import type { AgentAvailability } from '../../check.js';
import type { AgentProfile } from '../../ports.js';

export interface SurfaceControlClient {
  call?(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** 检查请求（列模型与可用性检查）与运行请求（引擎会话执行），与清单 `runtime.nativeCapabilities` 一致。 */
export const LOCAL_ENGINES_REQUESTS = Object.freeze({
  check: 'local-engines-check',
  runtime: 'local-engines-runtime',
});

type GrantPurpose = 'check' | 'run' | 'both';

export type EngineProgram = Pick<AgentProfile, 'id' | 'provider' | 'command'>;

export interface LocalEnginesPort {
  check(id: string): Promise<AgentAvailability>;
  /** 平台没交进程授权口时缺席。 */
  readonly authorize?: (profile: EngineProgram) => Promise<boolean>;
}

export function createLocalEnginesPort(client: SurfaceControlClient): LocalEnginesPort {
  const platformCall = client.call?.bind(client);
  return {
    async check(id) {
      return (await client.callControl('local-engines.check', { id })) as AgentAvailability;
    },
    ...(platformCall === undefined
      ? {}
      : {
          authorize: (profile: EngineProgram) => authorizeProgram(platformCall, profile, 'both'),
        }),
  };
}

function requestsFor(profile: EngineProgram, purpose: GrantPurpose, command: string) {
  return [
    ...(purpose === 'run'
      ? []
      : [{ requestId: LOCAL_ENGINES_REQUESTS.check, executableId: profile.provider, command }]),
    ...(purpose === 'check'
      ? []
      : [{ requestId: LOCAL_ENGINES_REQUESTS.runtime, executableId: profile.provider, command }]),
  ];
}

async function authorizeProgram(
  platformCall: NonNullable<SurfaceControlClient['call']>,
  profile: EngineProgram,
  purpose: GrantPurpose,
): Promise<boolean> {
  let result: { authorized?: boolean };
  try {
    result = (await platformCall('process-grants.authorize', {
      requests: requestsFor(profile, purpose, profile.command),
    })) as { authorized?: boolean };
  } catch (error) {
    // 系统里找不到 codex 时，退到 ChatGPT 桌面版随包分发的那一份再试一次。
    if (profile.provider !== 'codex' || profile.command !== 'codex') {
      throw error;
    }
    try {
      result = (await platformCall('process-grants.authorize', {
        requests: requestsFor(profile, purpose, CHATGPT_CODEX_EXECUTABLE),
      })) as { authorized?: boolean };
    } catch {
      throw error;
    }
  }
  return result.authorized === true;
}
