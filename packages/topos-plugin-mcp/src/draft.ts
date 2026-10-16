import type {
  McpHttpServerDraft,
  McpSecretValue,
  McpServerDraft,
  McpStdioServerDraft,
  SecretPatch,
} from './types.js';

/** 把控制面传来的未知 JSON 收窄成可写入的服务器草稿。 */
export function mcpServerDraftOf(raw: unknown): McpServerDraft {
  const value = recordOf(raw, 'MCP 服务器');
  const common = {
    id: stringOf(value.id, '服务器 id'),
    name: stringOf(value.name, '显示名'),
    toolApproval: approvalOf(value.toolApproval),
    ...toolLoadingOf(value),
    ...timeoutsOf(value),
  };
  if (value.transport === 'stdio') {
    return stdioDraftOf(value, common);
  }
  if (value.transport === 'streamable-http') {
    return httpDraftOf(value, common);
  }
  throw new Error('MCP 服务器传输类型无效。');
}

function stdioDraftOf(
  value: Record<string, unknown>,
  common: Omit<McpStdioServerDraft, 'transport' | 'command' | 'args' | 'cwd' | 'env'>,
): McpStdioServerDraft {
  return {
    ...common,
    transport: 'stdio',
    command: stringOf(value.command, '命令'),
    ...optionalStrings(value.args, 'args'),
    ...optionalString(value.cwd, 'cwd'),
    ...optionalPatches(value.env, 'env'),
  };
}

function httpDraftOf(
  value: Record<string, unknown>,
  common: Omit<McpHttpServerDraft, 'transport' | 'url' | 'bearer' | 'headers'>,
): McpHttpServerDraft {
  return {
    ...common,
    transport: 'streamable-http',
    ...optionalNonemptyString(value.url, 'url', 'URL'),
    ...(value.bearer === undefined ? {} : { bearer: patchOf(value.bearer, 'Bearer') }),
    ...optionalPatches(value.headers, 'headers'),
    ...(value.allowInsecureHttp === undefined
      ? {}
      : { allowInsecureHttp: booleanOf(value.allowInsecureHttp, '明文 HTTP 开关') }),
  };
}

function timeoutsOf(value: Record<string, unknown>) {
  const result: { connectTimeoutMs?: number; callTimeoutMs?: number } = {};
  for (const key of ['connectTimeoutMs', 'callTimeoutMs'] as const) {
    const raw = value[key];
    if (raw === undefined) {
      continue;
    }
    if (!Number.isInteger(raw) || Number(raw) <= 0) {
      throw new Error(`${key} 必须是正整数。`);
    }
    result[key] = Number(raw);
  }
  return result;
}

/** 省略即保留已存值，由 `manage.ts` 兑现；这里只拒绝写错的值。 */
function toolLoadingOf(value: Record<string, unknown>): Pick<McpServerDraft, 'toolLoading'> {
  const raw = value.toolLoading;
  if (raw === undefined) {
    return {};
  }
  if (raw !== 'eager' && raw !== 'deferred') {
    throw new Error('toolLoading 必须是 eager 或 deferred。');
  }
  return { toolLoading: raw };
}

function approvalOf(raw: unknown): 'ask' | 'trusted' {
  if (raw !== 'ask' && raw !== 'trusted') {
    throw new Error('toolApproval 必须是 ask 或 trusted。');
  }
  return raw;
}

function optionalStrings(raw: unknown, key: 'args'): Pick<McpStdioServerDraft, 'args'> {
  if (raw === undefined) {
    return {};
  }
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === 'string')) {
    throw new Error(`${key} 必须是字符串数组。`);
  }
  return { [key]: raw };
}

function optionalString(raw: unknown, key: 'cwd'): Pick<McpStdioServerDraft, 'cwd'> {
  return raw === undefined ? {} : { [key]: stringOf(raw, key) };
}

function optionalNonemptyString(
  raw: unknown,
  key: 'url',
  label: string,
): Pick<McpHttpServerDraft, 'url'> {
  return raw === undefined ? {} : { [key]: stringOf(raw, label) };
}

function optionalPatches(
  raw: unknown,
  key: 'env' | 'headers',
): { readonly [name: string]: Readonly<Record<string, SecretPatch>> | undefined } {
  if (raw === undefined) {
    return {};
  }
  const source = recordOf(raw, key);
  return {
    [key]: Object.fromEntries(
      Object.entries(source).map(([name, patch]) => [name, patchOf(patch, name)]),
    ),
  };
}

function patchOf(raw: unknown, label: string): SecretPatch {
  const patch = recordOf(raw, label);
  if (patch.operation === 'preserve' || patch.operation === 'delete') {
    return { operation: patch.operation };
  }
  if (patch.operation === 'replace') {
    return { operation: 'replace', value: secretOf(patch.value, label) };
  }
  throw new Error(`${label}的秘密补丁操作无效。`);
}

function secretOf(raw: unknown, label: string): McpSecretValue {
  const value = recordOf(raw, label);
  if (value.source === 'env') {
    return { source: 'env', name: stringOf(value.name, `${label}环境变量名`) };
  }
  if (value.source === 'literal') {
    return { source: 'literal', value: textOf(value.value, `${label}秘密值`) };
  }
  throw new Error(`${label}的秘密来源无效。`);
}

function recordOf(raw: unknown, label: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${label}必须是对象。`);
  }
  return raw as Record<string, unknown>;
}

function stringOf(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`${label}必须是非空字符串。`);
  }
  return raw;
}

function textOf(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new Error(`${label}必须是字符串。`);
  }
  return raw;
}

function booleanOf(raw: unknown, label: string): boolean {
  if (typeof raw !== 'boolean') {
    throw new Error(`${label}必须是布尔值。`);
  }
  return raw;
}
