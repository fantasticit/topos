import type { AgentProfile, ProcessSupervisor } from './ports.js';
import { capture } from './node/capture.js';
import { JsonLines } from './json-lines.js';
import { JsonRpc } from './providers/json-rpc.js';
import { errorText, providerEnvironment, record } from './providers/shared.js';
import { inspectExecutionCompatibility, profileCheckTurn } from './compatibility.js';
import { locateGrantableProgram, type GrantLookup } from './node/program.js';
import {
  denialCause,
  EXECUTABLE_RESOLUTION_FAILED,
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
  /**
   * `detail` 是谁说的：`program` 是外部程序自己的输出（已脱敏、原样），界面标出处；缺省是本插件
   * 自己的话。
   */
  readonly detailSource?: 'program';
  readonly checkedAt: number;
  readonly guideUrl: string;
}

type Finding = Pick<AgentAvailability, 'state' | 'detail' | 'detailSource' | 'cause' | 'reason'>;

const PLATFORM_DENIED_DETAIL = '本机程序启动失败。';
const NO_VERSION_DETAIL = '程序未返回有效版本。';

function grantMissingDetail(profile: AgentProfile): string {
  return `尚未授权梅莉运行本机 ${profile.name}。授权后即可使用本机账号执行任务。`;
}

/** 外部程序自己的输出：脱敏后原样保留并标出处；为空时退回本插件自己的那句话。 */
function programDetail(text: string, fallback: string): Pick<Finding, 'detail' | 'detailSource'> {
  const detail = redactDetail(text);
  return detail === '' ? { detail: fallback } : { detail, detailSource: 'program' };
}

/**
 * `lookup` 是授权失效后重新查找程序用的输入，与宿主授权预览同一组（宿主完整环境）；缺省时
 * 退回执行环境。
 */
export async function checkExternalProfile(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  environment: Readonly<Record<string, string>>,
  cwd: string,
  lookup: GrantLookup = { environment },
): Promise<AgentAvailability> {
  const base = {
    profileId: profile.id,
    checkedAt: Date.now(),
    guideUrl: {
      codex: 'https://developers.openai.com/codex/cli',
      claude: 'https://code.claude.com/docs/en/setup',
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
      return { ...base, ...programFailure(stderr, NO_VERSION_DETAIL, result.code) };
    }
    if (version === '') {
      // 跑起来了却不报版本：程序本身不提供所需接口，这是已证实的能力缺失。
      return {
        ...base,
        state: 'incompatible',
        cause: 'capability-missing',
        ...programDetail(stderr, NO_VERSION_DETAIL),
      };
    }
  } catch (error) {
    return { ...base, ...(await failureOf(error, profile, lookup)) };
  }
  try {
    const checks = { codex: checkCodex, claude: checkClaude };
    return { ...base, version, ...(await checks[profile.provider](profile, supervisor, env, cwd)) };
  } catch (error) {
    return { ...base, version, ...(await failureOf(error, profile, lookup)) };
  }
}

/**
 * 抛出的错误按**字段**分类：`ENOENT` 是找不到程序；平台拒绝码（`error.code`，沿 `cause` 链）
 * 按拒绝码分；JSON-RPC 的「未知方法」是能力缺失；其余只凭文字说得出网络或依赖，说不准即未知。
 * 兜底是「检查失败」，**不是**「版本不兼容」。
 */
async function failureOf(
  error: unknown,
  profile: AgentProfile,
  lookup: GrantLookup,
): Promise<Finding> {
  if ((error as { code?: unknown } | null)?.code === 'ENOENT') {
    return {
      state: 'not-installed',
      cause: 'program-missing',
      detail: redactDetail(errorText(error)),
    };
  }
  const denial = processDenialOf(error);
  if (denial === EXECUTABLE_RESOLUTION_FAILED) {
    return relocatedFinding(denial, profile, lookup, 'executable-mismatch');
  }
  if (denial !== undefined && denialCause(denial) === 'grant-missing') {
    // 未授权时平台在启动前就拒绝，程序没有运行；「已找到」要先按授权预览的口径找一次才说得出。
    return relocatedFinding(denial, profile, lookup, denial);
  }
  if (denial !== undefined) {
    return denialFinding(denial, profile);
  }
  if (unknownMethod(error)) {
    return {
      state: 'incompatible',
      cause: 'capability-missing',
      ...programDetail(errorText(error), PLATFORM_DENIED_DETAIL),
    };
  }
  return textFailure(errorText(error));
}

/**
 * 平台拒绝启动后，按「使用本机账号」的口径重新找程序：找不到即未安装；找得到按 `found` 这个
 * 拒绝码给结论（授权记下的程序已解析不到时是程序换了位置，未授权时是已找到待授权）。两种都与
 * 点按钮后宿主预览的结论一致，不会出现「要求授权、预览却找不到」的死路。
 */
async function relocatedFinding(
  code: string,
  profile: AgentProfile,
  lookup: GrantLookup,
  found: string,
): Promise<Finding> {
  try {
    await locateGrantableProgram(profile.provider, profile.command, lookup);
  } catch (error) {
    return {
      state: 'not-installed',
      cause: 'program-missing',
      reason: code,
      detail: redactDetail(errorText(error)),
    };
  }
  return denialFinding(found, profile, code);
}

function denialFinding(code: string, profile: AgentProfile, reason = code): Finding {
  const cause = denialCause(code);
  if (cause === 'program-changed') {
    return {
      state: 'permission-required',
      cause,
      reason,
      detail: `本机 ${profile.name} 已更新，程序授权已失效；请重新授权后继续。`,
    };
  }
  if (cause === 'grant-missing') {
    return { state: 'permission-required', cause, reason, detail: grantMissingDetail(profile) };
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

/** 外部程序输出的失败：原文标出处；没有输出时用本插件那句 `fallback`。 */
function programFailure(output: string, fallback: string, exitCode?: number | null): Finding {
  if (output === '') {
    return textFailure(fallback, exitCode);
  }
  return { ...textFailure(output, exitCode), ...programDetail(output, fallback) };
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
    return programFailure(detail, '认证检查命令执行失败，请更新 Claude Code 后重试。', auth.code);
  }
  if (output === '') {
    return { state: 'auth-unknown', detail: '认证检查未返回结果。' };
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
    ? programFailure(detail, '认证检查命令执行失败，请更新程序后重试。', auth.code)
    : { state: 'auth-unknown', detail: '程序未报告登录状态。' };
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
    const said = programDetail(
      help.stderr.toString('utf8').trim(),
      '无法启动 Codex 服务，请更新程序后重试。',
    );
    const cause = textCause(said.detail ?? '', help.code);
    // 子命令跑不起来且看不出网络或依赖问题：程序不提供这个子命令，按能力缺失处理。
    return cause === 'unknown'
      ? { state: 'incompatible', cause: 'capability-missing', ...said }
      : { state: 'check-failed', cause, ...said };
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
        ...programDetail(errorText(error), PLATFORM_DENIED_DETAIL),
      };
    }
    return { state: 'auth-unknown', ...programDetail(errorText(error), '认证检查未返回结果。') };
  }
}

function missingProgram(message: string): boolean {
  return /ENOENT|未找到程序/iu.test(message);
}
