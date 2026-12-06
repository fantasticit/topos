import path from 'node:path';

import {
  MCP_CONFIG_KEY,
  MCP_CONFIG_VERSION,
  type McpConfigDoc,
  type McpHttpServerConfig,
  type McpSecretValue,
  type McpServerCommon,
  type McpServerConfig,
  type McpStdioServerConfig,
  type McpToolLoading,
  DEFAULT_MCP_TOOL_LOADING,
} from './types.js';
import { isMcpServerId } from './server-id.js';

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** 这一格缺席（旧配置、未显式选择）一律按 deferred 读，不改写存储。 */
export function mcpToolLoadingOf(server: Pick<McpServerCommon, 'toolLoading'>): McpToolLoading {
  return server.toolLoading ?? DEFAULT_MCP_TOOL_LOADING;
}

export class McpConfigError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'McpConfigError';
  }
}

export const EMPTY_MCP_CONFIG: McpConfigDoc = Object.freeze({
  version: MCP_CONFIG_VERSION,
  servers: Object.freeze([]),
});

export function mcpConfigOf(extensions: Readonly<Record<string, unknown>>): McpConfigDoc {
  const raw = extensions[MCP_CONFIG_KEY];
  if (raw === undefined) {
    return EMPTY_MCP_CONFIG;
  }
  const doc = recordOf(raw, MCP_CONFIG_KEY);
  if (doc.version !== MCP_CONFIG_VERSION || !Array.isArray(doc.servers)) {
    throw new McpConfigError('MCP 配置版本或服务器列表无效。');
  }
  const servers = doc.servers.map((server, index) => serverOf(server, index));
  const ids = new Set(servers.map((server) => server.id));
  if (ids.size !== servers.length) {
    throw new McpConfigError('MCP 服务器 id 不得重复。');
  }
  return { version: MCP_CONFIG_VERSION, servers };
}

function serverOf(raw: unknown, index: number): McpServerConfig {
  const label = `MCP 服务器第 ${String(index + 1)} 项`;
  const value = recordOf(raw, label);
  const common = commonOf(value, label);
  if (value.transport === 'stdio') {
    return stdioOf(value, common, label);
  }
  if (value.transport === 'streamable-http') {
    return httpOf(value, common, label);
  }
  throw new McpConfigError(`${label}使用了不支持的传输类型。`);
}

function commonOf(value: Record<string, unknown>, label: string): McpServerCommon {
  const id = stringOf(value.id, `${label} id`);
  if (!isMcpServerId(id)) {
    throw new McpConfigError(`${label} id 必须是 1 至 32 位小写 slug。`);
  }
  const enabled = booleanOf(value.enabled, `${label} enabled`);
  const toolApproval = value.toolApproval;
  if (toolApproval !== 'ask' && toolApproval !== 'trusted') {
    throw new McpConfigError(`${label}审批策略无效。`);
  }
  const toolLoading = value.toolLoading;
  if (toolLoading !== undefined && toolLoading !== 'eager' && toolLoading !== 'deferred') {
    throw new McpConfigError(`${label}工具加载方式无效。`);
  }
  return {
    id,
    name: stringOf(value.name, `${label}显示名`),
    enabled,
    toolApproval,
    ...(toolLoading === undefined ? {} : { toolLoading }),
    ...optionalTimeoutsOf(value, label),
  };
}

function stdioOf(
  value: Record<string, unknown>,
  common: McpServerCommon,
  label: string,
): McpStdioServerConfig {
  const cwd = optionalStringOf(value.cwd, `${label}工作目录`);
  if (cwd !== undefined && !path.isAbsolute(cwd)) {
    throw new McpConfigError(`${label}工作目录必须是绝对路径。`);
  }
  return {
    ...common,
    transport: 'stdio',
    command: stringOf(value.command, `${label}命令`),
    ...optionalStringArray('args', value.args, label),
    ...(cwd === undefined ? {} : { cwd }),
    ...optionalSecretMap('env', value.env, label),
  };
}

function httpOf(
  value: Record<string, unknown>,
  common: McpServerCommon,
  label: string,
): McpHttpServerConfig {
  const url = urlOf(value.url, label);
  const bearer = value.bearer === undefined ? undefined : secretOf(value.bearer, `${label} Bearer`);
  return {
    ...common,
    transport: 'streamable-http',
    url: url.href,
    ...(bearer === undefined ? {} : { bearer }),
    ...optionalSecretMap('headers', value.headers, label),
    ...(value.allowInsecureHttp === undefined
      ? {}
      : { allowInsecureHttp: booleanOf(value.allowInsecureHttp, `${label}明文 HTTP 开关`) }),
    ...(value.legacySse === undefined
      ? {}
      : { legacySse: booleanOf(value.legacySse, `${label} SSE 传输开关`) }),
  };
}

function urlOf(raw: unknown, label: string): URL {
  let url: URL;
  try {
    url = new URL(stringOf(raw, `${label} URL`));
  } catch {
    throw new McpConfigError(`${label} URL 无效。`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new McpConfigError(`${label} URL 只支持 http 或 https。`);
  }
  return url;
}

function optionalTimeoutsOf(
  value: Record<string, unknown>,
  label: string,
): Pick<McpServerCommon, 'connectTimeoutMs' | 'callTimeoutMs'> {
  const result: { connectTimeoutMs?: number; callTimeoutMs?: number } = {};
  for (const field of ['connectTimeoutMs', 'callTimeoutMs'] as const) {
    const raw = value[field];
    if (raw === undefined) {
      continue;
    }
    if (!Number.isInteger(raw) || Number(raw) <= 0) {
      throw new McpConfigError(`${label}超时必须是正整数。`);
    }
    result[field] = Number(raw);
  }
  return result;
}

function optionalStringArray(
  key: 'args',
  raw: unknown,
  label: string,
): Pick<McpStdioServerConfig, 'args'> {
  if (raw === undefined) {
    return {};
  }
  if (!Array.isArray(raw) || !raw.every((item) => typeof item === 'string')) {
    throw new McpConfigError(`${label}参数必须是字符串数组。`);
  }
  return { [key]: raw };
}

function optionalSecretMap(
  key: 'env' | 'headers',
  raw: unknown,
  label: string,
): { readonly [name: string]: Readonly<Record<string, McpSecretValue>> | undefined } {
  if (raw === undefined) {
    return {};
  }
  const source = recordOf(raw, `${label} ${key}`);
  const entries = Object.entries(source).map(
    ([name, value]) => [name, secretOf(value, name)] as const,
  );
  return { [key]: Object.fromEntries(entries) };
}

function secretOf(raw: unknown, label: string): McpSecretValue {
  const value = recordOf(raw, label);
  if (value.source === 'env') {
    const name = stringOf(value.name, `${label}环境变量名`);
    if (!ENV_NAME.test(name)) {
      throw new McpConfigError(`${label}环境变量名无效。`);
    }
    return { source: 'env', name };
  }
  if (value.source === 'literal') {
    return { source: 'literal', value: stringOf(value.value, `${label}秘密值`, true) };
  }
  throw new McpConfigError(`${label}秘密来源无效。`);
}

function recordOf(raw: unknown, label: string): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new McpConfigError(`${label}必须是对象。`);
  }
  return raw as Record<string, unknown>;
}

function stringOf(raw: unknown, label: string, allowEmpty = false): string {
  if (typeof raw !== 'string' || (!allowEmpty && raw.trim() === '')) {
    throw new McpConfigError(`${label}必须是非空字符串。`);
  }
  return raw;
}

function optionalStringOf(raw: unknown, label: string): string | undefined {
  return raw === undefined ? undefined : stringOf(raw, label);
}

function booleanOf(raw: unknown, label: string): boolean {
  if (typeof raw !== 'boolean') {
    throw new McpConfigError(`${label}必须是布尔值。`);
  }
  return raw;
}
