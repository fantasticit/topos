/**
 * **`.gitignore` 规则的一个够用子集**，给工作区文件检索用（`workspace-file-search.ts`）。
 *
 * 支持：注释与空行、`!` 取反、结尾 `/` 只认目录、开头或中间带 `/` 即相对规则文件所在
 * 目录锚定、`*` / `?` / `[...]` / `**`、`\` 转义。同一路径以最后一条命中的规则为准；
 * 父目录被忽略时检索根本不会走进去，所以「父目录排除后子项无法取反」自然成立。
 *
 * 不支持：结尾空格保留（`\ `）、`core.excludesFile` 与 `.git/info/exclude`。这里买的是
 * 「`@` 不被构建产物和依赖目录淹没」，不是与 git 逐字节一致。
 */

export interface IgnoreRule {
  /** 规则文件所在目录，工作区相对路径；根目录是空串。 */
  readonly base: string;
  readonly negate: boolean;
  readonly directoryOnly: boolean;
  /** 带斜杠的规则对相对 `base` 的整条路径匹配，否则只对名字匹配。 */
  readonly anchored: boolean;
  readonly pattern: RegExp;
}

function classSource(glob: string, open: number): { source: string; next: number } {
  const close = glob.indexOf(']', open + 2);
  if (close === -1) {
    return { source: '\\[', next: open + 1 };
  }
  const body = glob
    .slice(open + 1, close)
    .replace(/^!/u, '^')
    .replace(/\\/gu, '\\\\');
  return { source: `[${body}]`, next: close + 1 };
}

function starSource(glob: string, at: number): { source: string; next: number } {
  if (glob[at + 1] !== '*') {
    return { source: '[^/]*', next: at + 1 };
  }
  const atStart = at === 0 || glob[at - 1] === '/';
  if (atStart && glob[at + 2] === '/') {
    return { source: '(?:.*/)?', next: at + 3 };
  }
  return { source: '.*', next: at + 2 };
}

function tokenSource(glob: string, at: number): { source: string; next: number } {
  const char = glob[at] ?? '';
  if (char === '*') {
    return starSource(glob, at);
  }
  if (char === '?') {
    return { source: '[^/]', next: at + 1 };
  }
  if (char === '[') {
    return classSource(glob, at);
  }
  if (char === '\\' && at + 1 < glob.length) {
    return { source: escapeLiteral(glob[at + 1] ?? ''), next: at + 2 };
  }
  return { source: escapeLiteral(char), next: at + 1 };
}

function escapeLiteral(char: string): string {
  return char.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function globToRegExp(glob: string): RegExp {
  let source = '';
  let at = 0;
  while (at < glob.length) {
    const token = tokenSource(glob, at);
    source += token.source;
    at = token.next;
  }
  return new RegExp(`^${source}$`, 'u');
}

function ruleOf(line: string, base: string): IgnoreRule | undefined {
  let text = line.trimEnd();
  if (text === '' || text.startsWith('#')) {
    return undefined;
  }
  const negate = text.startsWith('!');
  if (negate) {
    text = text.slice(1);
  }
  const directoryOnly = text.endsWith('/');
  if (directoryOnly) {
    text = text.replace(/\/+$/u, '');
  }
  const anchored = text.includes('/');
  text = text.replace(/^\//u, '');
  if (text === '') {
    return undefined;
  }
  return { base, negate, directoryOnly, anchored, pattern: globToRegExp(text) };
}

/** 解析一份 `.gitignore` 的正文。`base` 是它所在目录的工作区相对路径。 */
export function parseIgnoreRules(text: string, base: string): IgnoreRule[] {
  return text.split(/\r?\n/u).flatMap((line) => {
    const rule = ruleOf(line, base);
    return rule === undefined ? [] : [rule];
  });
}

function relativeTo(base: string, target: string): string | undefined {
  if (base === '') {
    return target;
  }
  return target.startsWith(`${base}/`) ? target.slice(base.length + 1) : undefined;
}

function ruleMatches(rule: IgnoreRule, target: string, isDirectory: boolean): boolean {
  if (rule.directoryOnly && !isDirectory) {
    return false;
  }
  const relative = relativeTo(rule.base, target);
  if (relative === undefined) {
    return false;
  }
  const subject = rule.anchored ? relative : relative.slice(relative.lastIndexOf('/') + 1);
  return rule.pattern.test(subject);
}

/** 这条工作区相对路径被忽略了吗。规则按从浅到深、文件内从上到下的次序给出。 */
export function isIgnored(
  rules: readonly IgnoreRule[],
  target: string,
  isDirectory: boolean,
): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (ruleMatches(rule, target, isDirectory)) {
      ignored = !rule.negate;
    }
  }
  return ignored;
}
