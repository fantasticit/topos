import type { AgentProfile, ProcessSupervisor } from './ports.js';
import { capture } from './node/capture.js';
import { JsonLines } from './json-lines.js';
import { JsonRpc } from './providers/json-rpc.js';
import { errorText, providerEnvironment, record } from './providers/shared.js';

export type AgentAvailabilityState =
  'not-installed' | 'incompatible' | 'not-authenticated' | 'auth-unknown' | 'ready';
export interface AgentAvailability {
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
    guideUrl:
      profile.provider === 'codex'
        ? 'https://developers.openai.com/codex/cli'
        : 'https://code.claude.com/docs/en/setup',
  };
  const env = providerEnvironment(environment);
  let version: string;
  try {
    const result = await capture(supervisor, profile.command, ['--version'], cwd, env);
    if (result.error !== undefined) {
      return { ...base, state: 'not-installed', detail: result.error };
    }
    version = result.stdout.toString('utf8').trim();
    if (result.code !== 0 || version === '') {
      return { ...base, state: 'incompatible' };
    }
  } catch (error) {
    return { ...base, state: 'not-installed', detail: errorText(error) };
  }
  try {
    const state =
      profile.provider === 'codex'
        ? await checkCodex(profile, supervisor, env, cwd)
        : await checkClaude(profile, supervisor, env, cwd);
    return { ...base, version, state };
  } catch (error) {
    return { ...base, version, state: 'auth-unknown', detail: errorText(error) };
  }
}

async function checkClaude(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<AgentAvailabilityState> {
  const help = await capture(supervisor, profile.command, ['--help'], cwd, env);
  const flags = help.stdout.toString('utf8');
  if (!flags.includes('--include-partial-messages') || !flags.includes('--resume')) {
    return 'incompatible';
  }
  const auth = await capture(supervisor, profile.command, ['auth', 'status', '--json'], cwd, env);
  const state = record(JSON.parse(auth.stdout.toString('utf8')) as unknown);
  if (state.loggedIn === true && auth.code === 0) {
    return 'ready';
  }
  return state.loggedIn === false ? 'not-authenticated' : 'auth-unknown';
}

async function checkCodex(
  profile: AgentProfile,
  supervisor: ProcessSupervisor,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<AgentAvailabilityState> {
  const help = await capture(supervisor, profile.command, ['app-server', '--help'], cwd, env);
  if (help.code !== 0 || !help.stdout.toString('utf8').includes('--listen')) {
    return 'incompatible';
  }
  const rpc = new JsonRpc(() => undefined);
  const parser = new JsonLines((event) => rpc.receive(event));
  const child = await supervisor.launch({
    command: profile.command,
    args: ['app-server', '--listen', 'stdio://'],
    cwd,
    env,
    stdout: (bytes) => {
      try {
        parser.push(bytes);
      } catch (error) {
        rpc.close(new Error(errorText(error)));
      }
    },
    stderr() {},
  });
  rpc.child = child;
  void child.exited.then(() => rpc.close(new Error('外部程序已退出。')));
  try {
    await rpc.request('initialize', { clientInfo: { name: 'topos', version: '0.0.1' } });
    await rpc.notification('initialized');
    const auth = await rpc.request('account/read', { refreshToken: false });
    if (auth.account !== null && typeof auth.account === 'object') {
      return 'ready';
    }
    if (auth.requiresOpenaiAuth === false) {
      return 'ready';
    }
    return auth.account === null ? 'not-authenticated' : 'auth-unknown';
  } finally {
    rpc.close(new Error('检测结束。'));
    await child.stop();
  }
}
