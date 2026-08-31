export type ParsedCommand =
  | { readonly kind: 'skill'; readonly action: 'list' }
  | { readonly kind: 'skill'; readonly action: 'remove'; readonly name: string }
  | {
      readonly kind: 'skill';
      readonly action: 'add';
      readonly source: string;
      readonly as: string | undefined;
      readonly force: boolean;
    }
  | { readonly kind: 'usage-error'; readonly message: string };
function usageError(message: string): ParsedCommand {
  return { kind: 'usage-error', message };
}
function valueAt(argv: readonly string[], index: number): string | undefined {
  const value = argv[index];
  return value === undefined || value.startsWith('-') ? undefined : value;
}
/** `skill list | add <源> [--as <名>] [--force] | remove <名>`。 */
export function parseSkill(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  if (action === 'list') {
    return { kind: 'skill', action: 'list' };
  }
  if (action === 'remove') {
    const name = argv[1];
    return name === undefined || name.startsWith('-')
      ? usageError('skill remove 需要一个技能名')
      : { kind: 'skill', action: 'remove', name };
  }
  if (action !== 'add') {
    return usageError(`skill 只有 list / add / remove 三个子命令，收到：${action ?? '（空）'}`);
  }
  const source = argv[1];
  if (source === undefined || source.startsWith('-')) {
    return usageError('skill add 需要一个目录或 git 地址');
  }
  let as: string | undefined;
  let force = false;
  let index = 2;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--force') {
      force = true;
      index += 1;
      continue;
    }
    if (token !== '--as') {
      return usageError(`未知参数：${token}`);
    }
    as = valueAt(argv, index + 1);
    if (as === undefined) {
      // 当成空串会让技能装到一个名字为空的目录下，而那时模型一条都看不见。
      return usageError('--as 需要一个技能名');
    }
    index += 2;
  }
  return { kind: 'skill', action: 'add', source, as, force };
}
