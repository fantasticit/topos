/** 有界 glob，不使用用户正则；解析不确定时不授予模式权限。 */
const MAX_COMMAND = 32_768;
const MAX_PATTERNS = 32;
const COMMAND_WORD = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/u;
const INDIRECT_COMMAND = new Set([
  'bash',
  'sh',
  'zsh',
  'fish',
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
  'python',
  'python3',
  'node',
  'deno',
  'ruby',
  'perl',
  'eval',
  'exec',
  'command',
  'env',
  'sudo',
  'xargs',
  'find',
  'source',
  'cd',
  'pushd',
  'popd',
  'set-location',
  'sl',
  'chdir',
  'set-alias',
  'new-alias',
  'sal',
  'nal',
  'invoke-expression',
  'iex',
  'invoke-command',
  'icm',
  'start-process',
  'saps',
  'start',
  'if',
  'for',
  'foreach',
  'while',
  'until',
  'function',
  'do',
  'switch',
  'trap',
  'time',
  'coproc',
  // 这些内置命令会再次解释参数、执行回调或改变后续命令解析；单引号并非安全边界。
  'declare',
  'typeset',
  'local',
  'let',
  'export',
  'readonly',
  'unset',
  'read',
  'readarray',
  'mapfile',
  'printf',
  'getopts',
  'alias',
  'unalias',
  'enable',
  'shopt',
  'set',
  'hash',
  'compgen',
  'complete',
  'compopt',
  'bind',
  'fc',
  'history',
  'case',
  'select',
  'test',
  'jobs',
  'bg',
  'fg',
  'wait',
  'disown',
  'kill',
  'ulimit',
  'umask',
  'suspend',
  'logout',
  'return',
  'exit',
  'shift',
  'break',
  'continue',
  'builtin',
  'nice',
  'nohup',
  'timeout',
  'stdbuf',
  'watch',
  'setsid',
  'busybox',
  'toybox',
  'cscript',
  'wscript',
  'mshta',
  'rscript',
]);

/** 多项式有界匹配，* 与 ? 之外的字符均按字面量比较。 */
export function commandGlobMatches(pattern: string, command: string): boolean {
  if (pattern.length > 512 || command.length > MAX_COMMAND) {
    return false;
  }
  if (pattern.endsWith(' *') && command === pattern.slice(0, -2)) {
    return true;
  }
  let matched = new Uint8Array(command.length + 1);
  matched[0] = 1;
  for (const token of pattern) {
    const next = new Uint8Array(command.length + 1);
    next[0] = token === '*' ? matched[0]! : 0;
    for (let i = 1; i <= command.length; i += 1) {
      if (token === '*') {
        next[i] = matched[i]! | next[i - 1]!;
      } else if (token === '?' || token === command[i - 1]) {
        next[i] = matched[i - 1]!;
      }
    }
    matched = next;
  }
  return matched[command.length] === 1;
}

export function validCommandPatterns(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_PATTERNS &&
    value.every(
      (pattern: unknown) =>
        typeof pattern === 'string' &&
        pattern.length <= 512 &&
        pattern === pattern.trim() &&
        COMMAND_WORD.test(pattern.split(' ')[0] ?? '') &&
        !hasControlCharacters(pattern) &&
        !/[;|&<>`$(){}]/u.test(pattern),
    )
  );
}

interface ScanState {
  quote: string;
  part: string;
  commands: string[];
}

function finishPart(state: ScanState): boolean {
  const command = state.part.trim();
  state.part = '';
  if (!command) {
    return false;
  }
  state.commands.push(command);
  return state.commands.length <= MAX_PATTERNS;
}

function safeSimpleCommand(command: string, shell: 'bash' | 'powershell'): boolean {
  if (literalLocation(command, shell)) {
    return true;
  }
  const [head = ''] = command.split(' ');
  const name = head.toLowerCase().replace(/\.(?:exe|com|cmd|bat)$/u, '');
  return (
    COMMAND_WORD.test(head) &&
    !INDIRECT_COMMAND.has(name) &&
    !/^(?:python|pypy|perl|ruby|lua|php|node|nodejs|tclsh)\d*(?:\.\d+)*$/u.test(name)
  );
}

function appendCharacter(state: ScanState, ch: string, shell: 'bash' | 'powershell'): boolean {
  if (state.quote === "'") {
    state.part += ch;
    if (ch === "'") {
      state.quote = '';
    }
    return true;
  }
  if (/[`$]/u.test(ch) || (shell === 'bash' && ch === '\\')) {
    return false;
  }
  if (state.quote === '"') {
    state.part += ch;
    if (ch === '"') {
      state.quote = '';
    }
    return true;
  }
  if ('<>#(){}[]@'.includes(ch)) {
    return false;
  }
  if (ch === "'" || ch === '"') {
    state.quote = ch;
  }
  if (ch === ' ' || ch === '\t') {
    if (!state.part.endsWith(' ')) {
      state.part += ' ';
    }
  } else {
    state.part += ch;
  }
  return true;
}

/** 仅接受简单调用；不剥离包装器，不解释变量、别名或脚本语言。 */
function hasControlCharacters(value: string, allowed: readonly number[] = []): boolean {
  return [...value].some((ch) => {
    const code = ch.charCodeAt(0);
    return (code < 32 || code === 127) && !allowed.includes(code);
  });
}

function hasAmbiguousPowerShellCharacters(command: string): boolean {
  // PowerShell 将弯引号视为语法引号；本扫描器只支持 ASCII 引号，不能把其当作普通参数。
  return (
    command.includes('--%') ||
    /[\u0085\u2018-\u201f]/u.test(command) ||
    [...command].some((ch) => /\s/u.test(ch) && !' \t\r\n'.includes(ch))
  );
}

function unsupportedCommandSyntax(command: string, shell: 'bash' | 'powershell'): boolean {
  return (
    command.length > MAX_COMMAND ||
    hasControlCharacters(command, [9, 10, 13]) ||
    (shell === 'powershell' && hasAmbiguousPowerShellCharacters(command))
  );
}

export function parseApprovalCommands(
  command: string,
  shell: 'bash' | 'powershell',
): readonly string[] | undefined {
  if (unsupportedCommandSyntax(command, shell)) {
    return undefined;
  }
  const state: ScanState = { quote: '', part: '', commands: [] };
  const source = command.replaceAll('\r\n', '\n');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    if (!state.quote && /[;|&\n\r]/u.test(ch)) {
      if (isBlankLine(state, ch)) {
        continue;
      }
      if (!finishPart(state)) {
        return undefined;
      }
      if (ch === '&' && source[i + 1] !== '&') {
        return undefined;
      }
      if ((ch === '|' || ch === '&') && source[i + 1] === ch) {
        i += 1;
      }
    } else if (!appendCharacter(state, ch, shell)) {
      return undefined;
    }
  }
  if (state.quote || (!state.part.trim() && /[|&]\s*$/u.test(source))) {
    return undefined;
  }
  if (state.part.trim() && !finishPart(state)) {
    return undefined;
  }
  const commands = state.commands.filter((part) => !literalOutput(part, shell));
  return commands.length > 0 && commands.every((part) => safeSimpleCommand(part, shell))
    ? commands
    : undefined;
}

function isBlankLine(state: ScanState, ch: string): boolean {
  return /[\n\r]/u.test(ch) && !state.part.trim();
}

/** PowerShell 独立的字符串表达式只输出文本；不移除变量插值或执行表达式。 */
function literalOutput(command: string, shell: 'bash' | 'powershell'): boolean {
  return shell === 'powershell' && /^(?:'(?:[^']|'')*'|"[^"`$]*")$/u.test(command);
}

function commandWords(command: string): string[] {
  return command.match(/(?:[^ '"\t\r\n]+|'[^']*'|"[^"]*")+/gu) ?? [];
}

/** 只解析已知形态的目录调用；候选范围由命令名通配规则决定。 */
function literalLocation(command: string, shell: 'bash' | 'powershell'): boolean {
  const words = commandWords(command);
  if (shell !== 'powershell' || !['cd', 'set-location'].includes(words[0]?.toLowerCase() ?? '')) {
    return false;
  }
  if (words.length === 1) {
    return true;
  }
  const index = ['-literalpath', '-path'].includes(words[1]?.toLowerCase() ?? '') ? 2 : 1;
  const value = words[index];
  return (
    words.length === index + 1 &&
    value !== undefined &&
    /^(?:"[^"*?[\]]+"|'[^'*?[\]]+'|[A-Za-z0-9_~./:\\-]+)$/u.test(value) &&
    (value === '-' || !value.startsWith('-')) &&
    validCommandPatterns([command])
  );
}

export function suggestCommandPatterns(
  command: string,
  shell: 'bash' | 'powershell',
): readonly string[] | undefined {
  const commands = parseApprovalCommands(command, shell);
  if (commands === undefined) {
    return undefined;
  }
  // 按命令名授权该程序的参数和子命令；不把整段复合命令交给一个跨命令通配符。
  const patterns = [...new Set(commands.map((part) => `${part.split(' ')[0]} *`))];
  return validCommandPatterns(patterns) ? patterns : undefined;
}
