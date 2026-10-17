import type { AgentProfile, ProcessSupervisor } from './ports.js';
import { capture } from './node/capture.js';
import { JsonLines } from './json-lines.js';
import { JsonRpc } from './providers/json-rpc.js';
import { errorText, providerEnvironment, record } from './providers/shared.js';
import { checkExecutionCompatibility, profileCheckTurn } from './compatibility.js';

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
  readonly version?: string;
  readonly detail?: string;
  readonly checkedAt: number;
  readonly guideUrl: string;
}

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
      return {
        ...base,
        state: failureState(result.error),
        detail: failureDetail(result.error),
      };
    }
    version = result.stdout.toString('utf8').trim();
    if (result.code !== 0 || version === '') {
      return {
        ...base,
        state: 'incompatible',
        detail:
          result.stderr.toString('utf8').trim() || '程序未返回有效版本，请检查程序路径和运行环境。',
      };
    }
  } catch (error) {
    const message = errorText(error);
    return {
      ...base,
      state:
        (error as { code?: string })?.code === 'ENOENT' ? 'not-installed' : failureState(message),
      detail: failureDetail(message),
    };
  }
  try {
    const checks = {
      codex: checkCodex,
      claude: checkClaude,
      gemini: checkGemini,
      antigravity: checkAntigravity,
    };
    const state = await checks[profile.provider](profile, supervisor, env, cwd);
    if (typeof state !== 'string' && state.detail?.includes('process capability 拒绝启动：')) {
      return {
        ...base,
        version,
        state: failureState(state.detail),
        detail: failureDetail(state.detail),
      };
    }
    return { ...base, version, ...(typeof state === 'string' ? { state } : state) };
  } catch (error) {
    const message = errorText(error);
    return { ...base, version, state: failureState(message), detail: failureDetail(message) };
  }
}

function failureState(message: string): AgentAvailabilityState {
  if (/grant-missing-or-revoked|process-policy-unavailable|deployment-ceiling/u.test(message)) {
    return 'permission-required';
  }
  if (message.includes('process capability 拒绝启动：')) {
    return 'check-failed';
  }
  return missingProgram(message) ? 'not-installed' : 'incompatible';
}

function failureDetail(message: string): string {
  if (/grant-missing-or-revoked|process-policy-unavailable|deployment-ceiling/u.test(message)) {
    return '运行时未取得本机程序授权。当前应用尚未提供授权入口，暂时无法检查或运行。';
  }
  return message.includes('process capability 拒绝启动：')
    ? '本机程序启动失败，请查看应用日志并重试。'
    : message;
}

async function checkClaude(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Pick<AgentAvailability, 'state' | 'detail'>> {
  const incompatibility = await checkExecutionCompatibility(
    profileCheckTurn(profile, cwd),
    supervisor,
    env,
  );
  if (incompatibility !== undefined) {
    return { state: 'incompatible', detail: incompatibility };
  }
  const auth = await capture(supervisor, profile.command, ['auth', 'status', '--json'], cwd, env);
  if (auth.error !== undefined) {
    return {
      state: missingProgram(auth.error) ? 'not-installed' : 'incompatible',
      detail: auth.error,
    };
  }
  const output = auth.stdout.toString('utf8').trim();
  const detail = auth.stderr.toString('utf8').trim();
  if (auth.code !== 0 && !output.startsWith('{')) {
    return {
      state: 'incompatible',
      detail: detail || '认证检查命令执行失败，请更新 Claude Code 后重试。',
    };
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
    return { state: 'not-authenticated' };
  }
  return auth.code !== 0
    ? { state: 'incompatible', detail: detail || '认证检查命令执行失败，请更新程序后重试。' }
    : { state: 'auth-unknown', detail: '程序未报告登录状态，请在本机 CLI 中确认。' };
}

async function checkCodex(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Pick<AgentAvailability, 'state' | 'detail'>> {
  const help = await capture(supervisor, profile.command, ['app-server', '--help'], cwd, env);
  /*
   * `app-server` 本身就是所需能力；`--listen` 是后来才公开的可选传输参数，早期版本默认
   * stdio 却不在帮助里列它。把某个可选 flag 当版本门槛，会把实际可握手的 Codex 误报
   * 成“不兼容”。真正的兼容性由下面那次 JSON-RPC 握手判断。
   */
  if (help.error !== undefined || help.code !== 0) {
    return {
      state: 'incompatible',
      detail:
        help.error ??
        (help.stderr.toString('utf8').trim() || '无法启动 Codex 服务，请更新程序后重试。'),
    };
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

async function checkCodexAccount(
  rpc: JsonRpc,
): Promise<Pick<AgentAvailability, 'state' | 'detail'>> {
  try {
    const auth = await rpc.request('account/read', { refreshToken: false });
    if (auth.account !== null && typeof auth.account === 'object') {
      return { state: 'ready' };
    }
    if (auth.requiresOpenaiAuth === false) {
      return { state: 'ready' };
    }
    return { state: auth.account === null ? 'not-authenticated' : 'auth-unknown' };
  } catch (error) {
    return { state: 'auth-unknown', detail: errorText(error) };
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
): Promise<Pick<AgentAvailability, 'state' | 'detail'>> {
  const detail = await checkExecutionCompatibility(profileCheckTurn(profile, cwd), supervisor, env);
  return detail === undefined ? { state: 'auth-unknown' } : { state: 'incompatible', detail };
}

async function checkAntigravity(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Pick<AgentAvailability, 'state' | 'detail'>> {
  const detail = await checkExecutionCompatibility(profileCheckTurn(profile, cwd), supervisor, env);
  return detail === undefined
    ? {
        state: 'auth-unknown',
        detail: '程序支持所需接口。请在本机运行 agy 完成登录，再发送任务验证连接。',
      }
    : { state: 'incompatible', detail };
}
