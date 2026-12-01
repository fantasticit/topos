import type { AgentProfile, ProcessSupervisor } from './ports.js';
import { capture } from './node/capture.js';
import { JsonLines } from './json-lines.js';
import { JsonRpc } from './providers/json-rpc.js';
import { errorText, providerEnvironment, record } from './providers/shared.js';
import { inspectExecutionCompatibility, profileCheckTurn } from './compatibility.js';
import {
  denialCause,
  processDenialOf,
  redactDetail,
  textCause,
  type FailureCause,
} from './failure-cause.js';

export type AgentAvailabilityState =
  | 'not-installed'
  | 'permission-required'
  | 'check-failed'
  | 'incompatible'
  | 'not-authenticated'
  | 'auth-unknown'
  | 'ready';
export interface AgentAvailability {
  readonly evidence?: 'execution';
  readonly successfulAt?: number;
  readonly evidenceAfter?: number;
  readonly profileId: string;
  readonly state: AgentAvailabilityState;
  /**
   * 这条结论的真实类别（协议字段，不是产品文字）。`state` 集合保持不变以兼容已落盘的旧结论，
   * 界面按 `state + cause` 选提示：例如同为「需要程序授权」，程序更新与从未授权给的恢复不同。
   */
  readonly cause?: FailureCause;
  /** 平台拒绝启动时的原始拒绝码，只供日志与诊断，不上界面。 */
  readonly reason?: string;
  readonly version?: string;
  /**
   * 能力所需的最低版本。**最低线实测前一律不填**（补充裁决：不编版本号）；有值且确实低于时界面
   * 才换成带版本号的提示。
   */
  readonly minimumVersion?: string;
  readonly detail?: string;
  readonly checkedAt: number;
  readonly guideUrl: string;
}

type Finding = Pick<AgentAvailability, 'state' | 'detail' | 'cause' | 'reason'>;

const GRANT_MISSING_DETAIL =
  '运行时尚未取得本机程序授权。请在 Agent 运行时设置中重新检查状态并确认授权。';
const PLATFORM_DENIED_DETAIL = '本机程序启动失败，请查看应用日志并重试。';

export async function checkExternalProfile(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  environment: Readonly<Record<string, string>>,
  cwd: string,
): Promise<AgentAvailability> {
  const base = {
    profileId: profile.id,
    checkedAt: Date.now(),
    guideUrl: {
      codex: 'https://developers.openai.com/codex/cli',
      claude: 'https://code.claude.com/docs/en/setup',
      gemini: 'https://geminicli.com/docs/get-started/authentication/',
      antigravity: 'https://antigravity.google/docs/cli/install/',
    }[profile.provider],
  };
  const env = providerEnvironment(environment);
  let version: string;
  try {
    const result = await capture(supervisor, profile.command, ['--version'], cwd, env);
    if (result.error !== undefined) {
      return { ...base, ...textFailure(result.error, result.code) };
    }
    version = result.stdout.toString('utf8').trim();
    const stderr = result.stderr.toString('utf8').trim();
    if (result.code !== 0) {
      return {
        ...base,
        ...textFailure(stderr || '程序未返回有效版本，请检查程序路径和运行环境。', result.code),
      };
    }
    if (version === '') {
      // 跑起来了却不报版本：程序本身不提供所需接口，这是已证实的能力缺失。
      return {
        ...base,
        state: 'incompatible',
        cause: 'capability-missing',
        detail: redactDetail(stderr) || '程序未返回有效版本，请检查程序路径和运行环境。',
      };
    }
  } catch (error) {
    return { ...base, ...failureOf(error, profile) };
  }
  try {
    const checks = {
      codex: checkCodex,
      claude: checkClaude,
      gemini: checkGemini,
      antigravity: checkAntigravity,
    };
    return { ...base, version, ...(await checks[profile.provider](profile, supervisor, env, cwd)) };
  } catch (error) {
    return { ...base, version, ...failureOf(error, profile) };
  }
}

/**
 * 抛出的错误按**字段**分类：`ENOENT` 是找不到程序；平台拒绝码（`error.code`，沿 `cause` 链）
 * 按拒绝码分；JSON-RPC 的「未知方法」是能力缺失；其余只凭文字说得出网络或依赖，说不准即未知。
 * 兜底是「检查失败」，**不是**「版本不兼容」。
 */
function failureOf(error: unknown, profile: AgentProfile): Finding {
  if ((error as { code?: unknown } | null)?.code === 'ENOENT') {
    return {
      state: 'not-installed',
      cause: 'program-missing',
      detail: redactDetail(errorText(error)),
    };
  }
  const denial = processDenialOf(error);
  if (denial !== undefined) {
    return denialFinding(denial, profile);
  }
  if (unknownMethod(error)) {
    return {
      state: 'incompatible',
      cause: 'capability-missing',
      detail: redactDetail(errorText(error)),
    };
  }
  return textFailure(errorText(error));
}

function denialFinding(code: string, profile: AgentProfile): Finding {
  const cause = denialCause(code);
  if (cause === 'program-changed') {
    return {
      state: 'permission-required',
      cause,
      reason: code,
      detail: `本机 ${profile.name} 已更新，程序授权已失效；请重新授权后继续。`,
    };
  }
  if (cause === 'grant-missing') {
    return { state: 'permission-required', cause, reason: code, detail: GRANT_MISSING_DETAIL };
  }
  return { state: 'check-failed', cause, reason: code, detail: PLATFORM_DENIED_DETAIL };
}

/** 只有一段文字和退出码时的分类；找不到程序仍判未安装，其余一律检查失败并带真实类别。 */
function textFailure(text: string, exitCode?: number | null): Finding {
  if (missingProgram(text)) {
    return { state: 'not-installed', cause: 'program-missing', detail: redactDetail(text) };
  }
  return { state: 'check-failed', cause: textCause(text, exitCode), detail: redactDetail(text) };
}

/** 实测：程序不认识某个方法时回 `-32600` 且文案含 `unknown variant`（不是 -32601）。 */
function unknownMethod(error: unknown): boolean {
  return (
    (error as { rpcCode?: unknown } | null)?.rpcCode === -32600 &&
    /unknown variant/iu.test(errorText(error))
  );
}

async function compatibilityFinding(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Finding | undefined> {
  const finding = await inspectExecutionCompatibility(
    profileCheckTurn(profile, cwd),
    supervisor,
    env,
  );
  if (finding === undefined) {
    return undefined;
  }
  return finding.kind === 'missing-flags'
    ? { state: 'incompatible', cause: 'capability-missing', detail: finding.detail }
    : textFailure(finding.detail, finding.exitCode);
}

async function checkClaude(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Finding> {
  const incompatibility = await compatibilityFinding(profile, supervisor, env, cwd);
  if (incompatibility !== undefined) {
    return incompatibility;
  }
  const auth = await capture(supervisor, profile.command, ['auth', 'status', '--json'], cwd, env);
  if (auth.error !== undefined) {
    return textFailure(auth.error, auth.code);
  }
  const output = auth.stdout.toString('utf8').trim();
  const detail = auth.stderr.toString('utf8').trim();
  if (auth.code !== 0 && !output.startsWith('{')) {
    return textFailure(detail || '认证检查命令执行失败，请更新 Claude Code 后重试。', auth.code);
  }
  if (output === '') {
    return { state: 'auth-unknown', detail: '认证检查未返回结果，请在本机 CLI 完成登录后重试。' };
  }
  let state;
  try {
    state = record(JSON.parse(output) as unknown);
  } catch {
    return {
      state: 'auth-unknown',
      detail: '认证检查返回格式无法识别，请更新 Claude Code 后重新检查。',
    };
  }
  if (state.loggedIn === true && auth.code === 0) {
    return { state: 'ready' };
  }
  if (state.loggedIn === false) {
    return { state: 'not-authenticated', cause: 'signed-out' };
  }
  return auth.code !== 0
    ? textFailure(detail || '认证检查命令执行失败，请更新程序后重试。', auth.code)
    : { state: 'auth-unknown', detail: '程序未报告登录状态，请在本机 CLI 中确认。' };
}

async function checkCodex(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Finding> {
  const help = await capture(supervisor, profile.command, ['app-server', '--help'], cwd, env);
  /*
   * `app-server` 本身就是所需能力；`--listen` 是后来才公开的可选传输参数，早期版本默认
   * stdio 却不在帮助里列它。把某个可选 flag 当版本门槛，会把实际可握手的 Codex 误报
   * 成“不兼容”。真正的兼容性由下面那次 JSON-RPC 握手判断。
   */
  if (help.error !== undefined) {
    return textFailure(help.error, help.code);
  }
  if (help.code !== 0) {
    const detail = help.stderr.toString('utf8').trim() || '无法启动 Codex 服务，请更新程序后重试。';
    const cause = textCause(detail, help.code);
    // 子命令跑不起来且看不出网络或依赖问题：程序不提供这个子命令，按能力缺失处理。
    return cause === 'unknown'
      ? { state: 'incompatible', cause: 'capability-missing', detail: redactDetail(detail) }
      : { state: 'check-failed', cause, detail: redactDetail(detail) };
  }
  const rpc = new JsonRpc(() => undefined);
  const parser = new JsonLines((event) => rpc.receive(event));
  const decoder = new TextDecoder();
  let diagnostics = '';
  const child = await supervisor.launch({
    command: profile.command,
    // 新旧 Codex 都以 stdio 作为 app-server 缺省传输，不绑定某一版的可选 flag。
    args: ['app-server'],
    cwd,
    env,
    stdout: (bytes) => {
      try {
        parser.push(bytes);
      } catch (error) {
        rpc.close(new Error(errorText(error)));
      }
    },
    stderr(bytes) {
      diagnostics = `${diagnostics}${decoder.decode(bytes, { stream: true })}`.slice(-8192);
    },
  });
  rpc.child = child;
  void child.exited.then((exit) =>
    rpc.close(new Error(exit.error ?? (diagnostics.trim() || '外部程序已退出。'))),
  );
  try {
    await rpc.request('initialize', { clientInfo: { name: 'topos', version: '0.0.1' } });
    await rpc.notification('initialized');
    return await checkCodexAccount(rpc);
  } finally {
    rpc.close(new Error('检测结束。'));
    await child.stop();
  }
}

async function checkCodexAccount(rpc: JsonRpc): Promise<Finding> {
  try {
    const auth = await rpc.request('account/read', { refreshToken: false });
    if (auth.account !== null && typeof auth.account === 'object') {
      return { state: 'ready' };
    }
    if (auth.requiresOpenaiAuth === false) {
      return { state: 'ready' };
    }
    return auth.account === null
      ? { state: 'not-authenticated', cause: 'signed-out' }
      : { state: 'auth-unknown' };
  } catch (error) {
    if (unknownMethod(error)) {
      return {
        state: 'incompatible',
        cause: 'capability-missing',
        detail: redactDetail(errorText(error)),
      };
    }
    return { state: 'auth-unknown', detail: redactDetail(errorText(error)) };
  }
}

function missingProgram(message: string): boolean {
  return /ENOENT|未找到程序/iu.test(message);
}

async function checkGemini(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Finding> {
  return (await compatibilityFinding(profile, supervisor, env, cwd)) ?? { state: 'auth-unknown' };
}

async function checkAntigravity(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Finding> {
  return (
    (await compatibilityFinding(profile, supervisor, env, cwd)) ?? {
      state: 'auth-unknown',
      detail: '程序支持所需接口。请在本机运行 agy 完成登录，再发送任务验证连接。',
    }
  );
}
