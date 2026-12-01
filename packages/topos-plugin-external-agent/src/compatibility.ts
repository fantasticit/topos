import type { AgentProfile, ProcessSupervisor, ProviderTurn } from './ports.js';
import { capture } from './node/capture.js';
import { claudeArgs, geminiArgs } from './providers/arguments.js';
import { antigravityArguments } from './providers/antigravity.js';
import { providerEnvironment } from './providers/shared.js';

/** 从实际 argv 的选项位置取参数，值即使以 -- 开头也不当作新选项。 */
function flagsOf(args: readonly string[]): string[] {
  const switches = new Set([
    '-p',
    '--verbose',
    '--include-partial-messages',
    '--skip-trust',
    '--strict-mcp-config',
    '--dangerously-skip-permissions',
  ]);
  const flags: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const flag = args[index]!;
    flags.push(flag === '-p' ? '--print' : flag);
    if (!switches.has(flag)) {
      index++;
    }
  }
  return [...new Set(flags)];
}

/**
 * 兼容性检查的结构化结论：`missing-flags` 是已证实的能力缺失；`help-failed` 只说明帮助命令没跑通，
 * 原因可能是依赖、网络或别的，调用方按退出码与输出另行分类，不能直接当成版本问题。
 */
export type CompatibilityFinding =
  | { readonly kind: 'missing-flags'; readonly detail: string }
  | { readonly kind: 'help-failed'; readonly detail: string; readonly exitCode: number | null };

export async function checkExecutionCompatibility(
  turn: ProviderTurn,
  supervisor: ProcessSupervisor,
  environment: Readonly<Record<string, string>>,
): Promise<string | undefined> {
  return (await inspectExecutionCompatibility(turn, supervisor, environment))?.detail;
}

export async function inspectExecutionCompatibility(
  turn: ProviderTurn,
  supervisor: ProcessSupervisor,
  environment: Readonly<Record<string, string>>,
): Promise<CompatibilityFinding | undefined> {
  if (turn.profile.provider === 'codex') {
    // Codex 的执行路径直接进行 initialize/thread/turn 协议握手。
    return undefined;
  }
  const builders = { claude: claudeArgs, gemini: geminiArgs, antigravity: antigravityArguments };
  const args = builders[turn.profile.provider](turn);
  const help = await capture(
    supervisor,
    turn.profile.command,
    ['--help'],
    turn.cwd,
    providerEnvironment(environment),
    undefined,
    turn.signal,
  );
  if (help.error !== undefined || help.code !== 0) {
    return {
      kind: 'help-failed',
      exitCode: help.code,
      detail:
        help.error ??
        (help.stderr.toString('utf8').trim() || '无法检查程序功能，请确认程序可正常启动后重试。'),
    };
  }
  const text = `${help.stdout.toString('utf8')}\n${help.stderr.toString('utf8')}`;
  const advertised = new Set(text.match(/--[a-z][a-z-]*/gu) ?? []);
  const missing = flagsOf(args).filter((flag) => !advertised.has(flag));
  return missing.length === 0
    ? undefined
    : {
        kind: 'missing-flags',
        detail: `${turn.profile.name} 不支持本次执行所需的参数（${missing.join('、')}）。请更新程序后重试。`,
      };
}

/** 设置页还要覆盖恢复会话所需的参数；运行时则检查本轮的真实入参。 */
export function profileCheckTurn(profile: AgentProfile, cwd: string): ProviderTurn {
  return {
    profile,
    cwd,
    prompt: '',
    sessionId: 'compatibility-check',
    signal: new AbortController().signal,
    emit: async () => {},
  };
}
