export interface ArtifactFilter {
  readonly runId: string | undefined;
  readonly artifactKind: string | undefined;
  readonly label: string | undefined;
  readonly history: boolean;
}
export type ParsedCommand =
  | { readonly kind: 'artifact'; readonly action: 'list'; readonly filter: ArtifactFilter }
  | { readonly kind: 'artifact'; readonly action: 'show'; readonly id: string }
  | {
      readonly kind: 'artifact';
      readonly action: 'get';
      readonly id: string;
      readonly out: string | undefined;
    }
  | { readonly kind: 'library'; readonly search: string | undefined; readonly all: boolean }
  | { readonly kind: 'usage-error'; readonly message: string };
function usageError(message: string): ParsedCommand {
  return { kind: 'usage-error', message };
}
function valueAt(argv: readonly string[], index: number): string | undefined {
  const value = argv[index];
  return value === undefined || value.startsWith('-') ? undefined : value;
}
/** `artifact list` 的四个筛选开关。认不出的开关是参数错误，不静默忽略。 */
function parseArtifactList(argv: readonly string[]): ParsedCommand {
  const filter = {
    runId: undefined as string | undefined,
    artifactKind: undefined as string | undefined,
    label: undefined as string | undefined,
    history: false,
  };
  const takers: Readonly<Record<string, 'runId' | 'artifactKind' | 'label'>> = {
    '--run': 'runId',
    '--kind': 'artifactKind',
    '--label': 'label',
  };
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--history') {
      filter.history = true;
      index += 1;
      continue;
    }
    const field = takers[token];
    if (field === undefined) {
      return usageError(`未知参数：${token}`);
    }
    const value = valueAt(argv, index + 1);
    if (value === undefined) {
      return usageError(`${token} 需要一个值`);
    }
    filter[field] = value;
    index += 2;
  }
  return { kind: 'artifact', action: 'list', filter };
}

/**
 * `artifact show|get <id>`。
 *
 * **缺标识一律是参数错误**，不给"默认取最近那一件"的猜测：猜错的后果是用户
 * 把一件不相干的东西取到了本地，而他以为自己拿到的是刚才那一份。
 */
function parseArtifactTarget(action: 'show' | 'get', argv: readonly string[]): ParsedCommand {
  const id = argv[0];
  if (id === undefined || id.startsWith('-')) {
    return usageError(`artifact ${action} 需要一个产物标识`);
  }
  if (action === 'show') {
    return argv.length > 1
      ? usageError(`未知参数：${String(argv[1])}`)
      : { kind: 'artifact', action: 'show', id };
  }
  let out: string | undefined;
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token !== '-o' && token !== '--out') {
      return usageError(`未知参数：${token}`);
    }
    out = valueAt(argv, index + 1);
    if (out === undefined) {
      return usageError(`${token} 需要一个目录`);
    }
    index += 2;
  }
  return { kind: 'artifact', action: 'get', id, out };
}

export function parseArtifact(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  const rest = argv.slice(1);
  if (action === 'list') {
    return parseArtifactList(rest);
  }
  if (action === 'show' || action === 'get') {
    return parseArtifactTarget(action, rest);
  }
  return usageError(`artifact 只有 list / show / get 三个子命令，收到：${action ?? '（空）'}`);
}

/**
 * `library [--search <q>] [--all]`。**缺省浏览当前工作空间的全部**。
 *
 * `--all` 跨所有工作空间——与桌面端的 `library.search-all` 是同一个能力：用户问的是
 * "我做过的那份东西在哪"，而他多半忘了那是在哪个空间里做的。
 */
export function parseLibrary(argv: readonly string[]): ParsedCommand {
  let search: string | undefined;
  let all = false;
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--all') {
      all = true;
      index += 1;
      continue;
    }
    if (token !== '--search') {
      return usageError(`未知参数：${token}`);
    }
    search = valueAt(argv, index + 1);
    if (search === undefined) {
      // 当成空串就等于"搜了个寂寞却列出全部"，而用户以为自己收窄了。
      return usageError('--search 需要一个检索词');
    }
    index += 2;
  }
  return { kind: 'library', search, all };
}
