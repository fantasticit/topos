import type { AgentProfile } from '@topos/plugin-external-agent';

export type ExternalArgs = { readonly kind: 'external-agent' } & (
  | { readonly action: 'list' | 'tasks' }
  | { readonly action: 'check' | 'remove'; readonly id: string }
  | { readonly action: 'upsert'; readonly profile: AgentProfile }
  | {
      readonly action: 'inspect' | 'logs' | 'diff' | 'cancel' | 'merge' | 'resume-pending';
      readonly id: string;
      readonly sessionId: string;
      readonly fingerprint?: string;
      readonly targetBranch?: string;
      readonly instructionId?: string;
    }
);

export function parseExternalArgs(
  argv: readonly string[],
): ExternalArgs | { kind: 'usage-error'; message: string } {
  try {
    return parse(argv);
  } catch (error) {
    return { kind: 'usage-error', message: String(error) };
  }
}
function parse(argv: readonly string[]): ExternalArgs {
  const [action, id] = argv;
  if (action === 'list' || action === 'tasks') {
    if (argv.length !== 1) {
      throw new Error('此命令不接受额外参数。');
    }
    return { kind: 'external-agent', action };
  }
  if (id === undefined || id.startsWith('-')) {
    throw new Error('请指定档案或任务标识。');
  }
  if (action === 'check' || action === 'remove') {
    if (argv.length !== 2) {
      throw new Error('此命令只接受一个档案标识。');
    }
    return { kind: 'external-agent', action, id };
  }
  const { values, take } = flagValues(argv);
  let result: ExternalArgs;
  if (action === 'upsert') {
    result = upsertArgs(id, take);
  } else if (isTaskAction(action)) {
    result = taskArgs(action, id, take);
  } else {
    throw new Error(
      'Agent 运行时命令支持 list、upsert、remove、check、tasks、inspect、logs、diff、merge、cancel。',
    );
  }
  if (values.size > 0) {
    throw new Error(`未知参数：${[...values.keys()].join('、')}`);
  }
  return result;
}

function flagValues(argv: readonly string[]) {
  const values = new Map<string, string>();
  for (let index = 2; index < argv.length; index += 2) {
    const flag = argv[index]!;
    const value = argv[index + 1];
    if (
      !flag.startsWith('--') ||
      value === undefined ||
      value.startsWith('--') ||
      values.has(flag)
    ) {
      throw new Error(`参数无效：${flag}`);
    }
    values.set(flag, value);
  }
  const take = (flag: string, fallback?: string): string | undefined => {
    const value = values.get(flag) ?? fallback;
    values.delete(flag);
    return value;
  };
  return { values, take };
}

function upsertArgs(
  id: string,
  take: (flag: string, fallback?: string) => string | undefined,
): ExternalArgs {
  const provider = take('--provider');
  if (
    provider !== 'codex' &&
    provider !== 'claude' &&
    provider !== 'gemini' &&
    provider !== 'antigravity'
  ) {
    throw new Error('--provider 只接受 codex、claude、gemini 或 antigravity。');
  }
  const enabled = take('--enabled', 'true');
  if (enabled !== 'true' && enabled !== 'false') {
    throw new Error('--enabled 只接受 true 或 false。');
  }
  const model = take('--model');
  return {
    kind: 'external-agent',
    action: 'upsert',
    profile: {
      id,
      provider,
      name: take('--name', id)!,
      command: take('--command', provider === 'antigravity' ? 'agy' : provider)!,
      enabled: enabled === 'true',
      ...(model === undefined || model === '' ? {} : { model }),
    },
  };
}

function isTaskAction(
  action: string | undefined,
): action is 'inspect' | 'logs' | 'diff' | 'cancel' | 'merge' | 'resume-pending' {
  return ['inspect', 'logs', 'diff', 'cancel', 'merge', 'resume-pending'].includes(action ?? '');
}

function taskArgs(
  action: Extract<ExternalArgs, { sessionId: string }>['action'],
  id: string,
  take: (flag: string) => string | undefined,
): ExternalArgs {
  const sessionId = take('--session');
  if (sessionId === undefined) {
    throw new Error('任务操作需要 --session 指定所属会话。');
  }
  const fingerprint = action === 'merge' ? take('--fingerprint') : undefined;
  const instructionId = action === 'resume-pending' ? take('--instruction') : undefined;
  if (action === 'resume-pending' && !instructionId) {
    throw new Error('继续执行前需要 --instruction 指定已经核对的轮次。');
  }
  const targetBranch =
    action === 'merge' || action === 'diff' ? take('--target-branch') : undefined;
  if (action === 'merge' && fingerprint === undefined) {
    throw new Error('合入前请运行 diff 审阅，并用 --fingerprint 提交该次审阅指纹。');
  }
  return {
    kind: 'external-agent',
    action,
    id,
    sessionId,
    ...(fingerprint === undefined ? {} : { fingerprint }),
    ...(targetBranch === undefined ? {} : { targetBranch }),
    ...(instructionId === undefined ? {} : { instructionId }),
  };
}
