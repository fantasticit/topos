import path from 'node:path';

import { mcpConfigOf } from './config.js';
import {
  MCP_CONFIG_KEY,
  type McpConfigDoc,
  type McpSecretValue,
  type McpServerConfig,
} from './types.js';

export interface McpImportError {
  readonly id: string;
  readonly message: string;
}

export interface McpImportResult {
  readonly config: McpConfigDoc;
  readonly errors: readonly McpImportError[];
}

export function importMcpServers(
  current: McpConfigDoc,
  raw: unknown,
  options: { readonly replace?: boolean } = {},
): McpImportResult {
  const root = recordOf(raw);
  const collection = recordOf(root?.mcpServers);
  if (collection === undefined) {
    return { config: current, errors: [{ id: '$root', message: '缺少 mcpServers 对象。' }] };
  }
  const imported: McpServerConfig[] = [];
  const errors: McpImportError[] = [];
  for (const [name, value] of Object.entries(collection)) {
    try {
      imported.push(importServer(name, value));
    } catch (error) {
      errors.push({ id: errorIdOf(name), message: messageOf(error) });
    }
  }
  errors.push(...conflictErrors(current, imported, options.replace === true));
  errors.push(...duplicateErrors(imported));
  if (errors.length > 0) {
    return { config: current, errors };
  }
  const importedIds = new Set(imported.map((server) => server.id));
  const kept =
    options.replace === true
      ? current.servers.filter((server) => !importedIds.has(server.id))
      : current.servers;
  const config = mcpConfigOf({ [MCP_CONFIG_KEY]: { version: 1, servers: [...kept, ...imported] } });
  return { config, errors: [] };
}

function importServer(name: string, raw: unknown): McpServerConfig {
  const value = recordOf(raw);
  if (value === undefined) {
    throw new Error('服务器配置必须是对象。');
  }
  const declaredTransport = value.type ?? value.transport;
  if (declaredTransport === 'sse') {
    throw new Error('不支持已弃用的 HTTP+SSE 传输。');
  }
  const hasCommand = typeof value.command === 'string';
  const hasUrl = typeof value.url === 'string';
  if (hasCommand === hasUrl) {
    throw new Error('必须且只能提供 command 或 url。');
  }
  return hasCommand ? importStdio(name, value) : importHttp(name, value);
}

function importStdio(name: string, value: Record<string, unknown>): McpServerConfig {
  if (value.cwd !== undefined && (typeof value.cwd !== 'string' || !path.isAbsolute(value.cwd))) {
    throw new Error('stdio 工作目录必须是绝对路径。');
  }
  if (value.args !== undefined && !stringArray(value.args)) {
    throw new Error('stdio args 必须是字符串数组。');
  }
  return {
    ...commonOf(name),
    transport: 'stdio',
    command: String(value.command),
    ...(value.args === undefined ? {} : { args: value.args as string[] }),
    ...(value.cwd === undefined ? {} : { cwd: value.cwd as string }),
    ...secretMapField('env', value.env),
  };
}

function importHttp(name: string, value: Record<string, unknown>): McpServerConfig {
  const declared = value.type ?? value.transport;
  if (declared !== undefined && declared !== 'http' && declared !== 'streamable-http') {
    throw new Error('无法识别 HTTP 传输类型。');
  }
  return {
    ...commonOf(name),
    transport: 'streamable-http',
    url: String(value.url),
    ...secretMapField('headers', value.headers),
  };
}

function commonOf(name: string) {
  return {
    id: idOf(name),
    name,
    enabled: false,
    toolApproval: 'ask' as const,
  };
}

function secretMapField(
  field: 'env' | 'headers',
  raw: unknown,
): { readonly [name: string]: Readonly<Record<string, McpSecretValue>> | undefined } {
  if (raw === undefined) {
    return {};
  }
  const values = recordOf(raw);
  if (values === undefined || !Object.values(values).every((value) => typeof value === 'string')) {
    throw new Error(`${field} 必须是字符串值对象。`);
  }
  return {
    [field]: Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, importedSecret(String(value))]),
    ),
  };
}

function importedSecret(value: string): McpSecretValue {
  const matched = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value);
  return matched?.[1] === undefined
    ? { source: 'literal', value }
    : { source: 'env', name: matched[1] };
}

function conflictErrors(
  current: McpConfigDoc,
  imported: readonly McpServerConfig[],
  replace: boolean,
): readonly McpImportError[] {
  if (replace) {
    return [];
  }
  const ids = new Set(current.servers.map((server) => server.id));
  return imported
    .filter((server) => ids.has(server.id))
    .map((server) => ({ id: server.id, message: '服务器 id 已存在；显式 replace 才能替换。' }));
}

function duplicateErrors(imported: readonly McpServerConfig[]): readonly McpImportError[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const server of imported) {
    if (seen.has(server.id)) {
      duplicates.add(server.id);
    }
    seen.add(server.id);
  }
  return [...duplicates].map((id) => ({ id, message: '多个导入项归一为同一个服务器 id。' }));
}

function idOf(name: string): string {
  const normalized = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (normalized === '') {
    throw new Error('服务器名称无法生成稳定 id。');
  }
  return normalized.slice(0, 32).replace(/[-_]+$/g, '');
}

/** 错误路径本身不再做会抛出的归一化；原始键就是用户定位导入项所需的信息。 */
function errorIdOf(name: string): string {
  try {
    return idOf(name);
  } catch {
    return name === '' ? '$item' : name;
  }
}

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}

function stringArray(raw: unknown): raw is readonly string[] {
  return Array.isArray(raw) && raw.every((item) => typeof item === 'string');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
