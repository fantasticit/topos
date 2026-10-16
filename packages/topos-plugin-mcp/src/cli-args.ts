import type { McpToolLoading } from './types.js';

export interface McpServerArgs {
  readonly id: string;
  readonly name?: string | undefined;
  readonly command?: string | undefined;
  readonly url?: string | undefined;
  readonly args: readonly string[];
  readonly cwd?: string | undefined;
  readonly envRefs: Readonly<Record<string, string>>;
  readonly headerRefs: Readonly<Record<string, string>>;
  readonly bearerEnv?: string | undefined;
  readonly secretSlots: readonly string[];
  readonly deleteSecretSlots: readonly string[];
  readonly allowInsecureHttp?: boolean | undefined;
  readonly toolLoading?: McpToolLoading | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly callTimeoutMs?: number | undefined;
}

export type McpArgs =
  | { readonly kind: 'mcp'; readonly action: 'list' }
  | {
      readonly kind: 'mcp';
      readonly action: 'remove' | 'enable' | 'disable' | 'trust' | 'untrust' | 'test';
      readonly id: string;
    }
  | { readonly kind: 'mcp'; readonly action: 'add' | 'update'; readonly server: McpServerArgs }
  | {
      readonly kind: 'mcp';
      readonly action: 'import';
      readonly source: string;
      readonly replace: boolean;
    };

type ParseResult = McpArgs | { readonly kind: 'usage-error'; readonly message: string };

export function parseMcpArgs(argv: readonly string[]): ParseResult {
  const action = argv[0];
  if (action === 'list') {
    return argv.length === 1 ? { kind: 'mcp', action } : error(`未知参数：${String(argv[1])}`);
  }
  if (action === 'import') {
    return parseImport(argv.slice(1));
  }
  if (isIdAction(action)) {
    const id = argv[1];
    return id === undefined || argv.length !== 2
      ? error(`mcp ${action} 需要且只接受一个服务器 id`)
      : { kind: 'mcp', action, id };
  }
  if (action === 'add' || action === 'update') {
    return parseServer(action, argv.slice(1));
  }
  return error(`mcp 子命令无效：${action ?? '（空）'}`);
}

function parseImport(argv: readonly string[]): ParseResult {
  const source = argv[0];
  if (source === undefined || source.startsWith('--')) {
    return error('mcp import 需要文件路径；使用 - 可从标准输入读取');
  }
  const rest = argv.slice(1);
  return rest.length === 0 || (rest.length === 1 && rest[0] === '--replace')
    ? { kind: 'mcp', action: 'import', source, replace: rest[0] === '--replace' }
    : error(`未知参数：${String(rest[0])}`);
}

function parseServer(action: 'add' | 'update', argv: readonly string[]): ParseResult {
  const id = argv[0];
  if (id === undefined || id.startsWith('-')) {
    return error(`mcp ${action} 需要服务器 id`);
  }
  const state: MutableServer = emptyServer(id);
  for (let index = 1; index < argv.length;) {
    const consumed = takeServerFlag(state, argv, index);
    if (typeof consumed === 'string') {
      return error(consumed);
    }
    index = consumed;
  }
  if (action === 'add' && (state.command === undefined) === (state.url === undefined)) {
    return error('mcp add 必须且只能提供 --command 或 --url');
  }
  return { kind: 'mcp', action, server: state };
}

interface MutableServer {
  id: string;
  name?: string;
  command?: string;
  url?: string;
  args: string[];
  cwd?: string;
  envRefs: Record<string, string>;
  headerRefs: Record<string, string>;
  bearerEnv?: string;
  secretSlots: string[];
  deleteSecretSlots: string[];
  allowInsecureHttp?: boolean;
  toolLoading?: McpToolLoading;
  connectTimeoutMs?: number;
  callTimeoutMs?: number;
}

function emptyServer(id: string): MutableServer {
  return { id, args: [], envRefs: {}, headerRefs: {}, secretSlots: [], deleteSecretSlots: [] };
}

function takeServerFlag(
  state: MutableServer,
  argv: readonly string[],
  index: number,
): number | string {
  const flag = argv[index] ?? '';
  const value = argv[index + 1];
  if (flag === '--allow-insecure-http' || flag === '--no-allow-insecure-http') {
    state.allowInsecureHttp = flag === '--allow-insecure-http';
    return index + 1;
  }
  if (value === undefined || value.startsWith('--')) {
    return `${flag} 需要一个值`;
  }
  const outcome = takeValuedFlag(state, flag, value);
  return outcome === true ? index + 2 : outcome;
}

/** 带值选项；消费成功返回 true，否则返回给用户看的错误。 */
function takeValuedFlag(state: MutableServer, flag: string, value: string): true | string {
  const scalar = scalarField(flag);
  if (scalar !== undefined) {
    state[scalar] = value;
    return true;
  }
  if (flag === '--arg') {
    state.args.push(value);
    return true;
  }
  if (flag === '--env' || flag === '--header') {
    const pair = pairOf(value, flag);
    if (typeof pair === 'string') {
      return pair;
    }
    (flag === '--env' ? state.envRefs : state.headerRefs)[pair[0]] = pair[1];
    return true;
  }
  if (flag === '--secret') {
    state.secretSlots.push(value);
    return true;
  }
  if (flag === '--delete-secret') {
    state.deleteSecretSlots.push(value);
    return true;
  }
  if (flag === '--tool-loading') {
    if (value !== 'eager' && value !== 'deferred') {
      return `${flag} 只接受 eager 或 deferred`;
    }
    state.toolLoading = value;
    return true;
  }
  if (flag === '--connect-timeout' || flag === '--call-timeout') {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return `${flag} 需要一个正整数`;
    }
    state[flag === '--connect-timeout' ? 'connectTimeoutMs' : 'callTimeoutMs'] = parsed;
    return true;
  }
  return `未知参数：${flag}`;
}

function scalarField(flag: string): 'name' | 'command' | 'url' | 'cwd' | 'bearerEnv' | undefined {
  return (
    {
      '--name': 'name',
      '--command': 'command',
      '--url': 'url',
      '--cwd': 'cwd',
      '--bearer-env': 'bearerEnv',
    } as const
  )[flag as '--name'];
}

function pairOf(raw: string, flag: string): readonly [string, string] | string {
  const at = raw.indexOf('=');
  return at <= 0 || at === raw.length - 1
    ? `${flag} 需要 NAME=ENV_NAME`
    : [raw.slice(0, at), raw.slice(at + 1)];
}

function isIdAction(raw: string | undefined): raw is Extract<McpArgs, { id: string }>['action'] {
  return ['remove', 'enable', 'disable', 'trust', 'untrust', 'test'].includes(raw ?? '');
}

function error(message: string): ParseResult {
  return { kind: 'usage-error', message };
}
