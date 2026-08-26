import type { HostBridge } from './host-bridge.js';

export interface McpSecretSummary {
  readonly configured: true;
  readonly source: 'environment' | 'stored';
  readonly name?: string | undefined;
}

export interface McpConfiguredSummary {
  readonly configured: true;
}

export interface McpSequenceSummary extends McpConfiguredSummary {
  readonly count: number;
}

interface McpServerBase {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly toolApproval: 'ask' | 'trusted';
  readonly connectTimeoutMs?: number | undefined;
  readonly callTimeoutMs?: number | undefined;
}

export interface McpStdioRow extends McpServerBase {
  readonly transport: 'stdio';
  readonly command: string;
  readonly args?: McpSequenceSummary | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, McpSecretSummary>> | undefined;
}

export interface McpHttpRow extends McpServerBase {
  readonly transport: 'streamable-http';
  readonly url: McpConfiguredSummary;
  readonly bearer?: McpSecretSummary | undefined;
  readonly headers?: Readonly<Record<string, McpSecretSummary>> | undefined;
  readonly allowInsecureHttp?: boolean | undefined;
}

export type McpServerRow = McpStdioRow | McpHttpRow;
export interface McpListing {
  readonly version: 1;
  readonly servers: readonly McpServerRow[];
}
export interface McpTestResult {
  readonly ok: boolean;
  readonly servers: readonly {
    readonly id: string;
    readonly tools: readonly string[];
    readonly protocolVersion?: string;
  }[];
  readonly diagnostics: readonly {
    readonly serverId: string;
    readonly phase: string;
    readonly message: string;
  }[];
}

export async function loadMcp(bridge: HostBridge): Promise<McpListing> {
  return listingOf(await bridge.call('mcp.list'));
}

export async function upsertMcp(
  bridge: HostBridge,
  server: Record<string, unknown>,
): Promise<McpListing> {
  return listingOf(await bridge.call('mcp.upsert', { server }));
}

export async function removeMcp(bridge: HostBridge, id: string): Promise<McpListing> {
  return listingOf(await bridge.call('mcp.remove', { id }));
}

export async function setMcpEnabled(
  bridge: HostBridge,
  id: string,
  enabled: boolean,
): Promise<McpListing> {
  return listingOf(await bridge.call('mcp.set-enabled', { id, enabled }));
}

export async function testMcp(bridge: HostBridge, id: string): Promise<McpTestResult> {
  return testResultOf(await bridge.call('mcp.test', { id }));
}

export async function importMcp(
  bridge: HostBridge,
  document: unknown,
  replace: boolean,
): Promise<{
  readonly config: McpListing;
  readonly errors: readonly { id: string; message: string }[];
}> {
  const raw = recordOf(await bridge.call('mcp.import', { document, replace }));
  return {
    config: listingOf(raw.config),
    errors: Array.isArray(raw.errors)
      ? raw.errors.flatMap((item) => {
          const row = recordOf(item);
          return typeof row.id === 'string' && typeof row.message === 'string'
            ? [{ id: row.id, message: row.message }]
            : [];
        })
      : [],
  };
}

function listingOf(raw: unknown): McpListing {
  const value = recordOf(raw);
  if (value.version !== 1 || !Array.isArray(value.servers)) {
    throw new Error('后台返回的 MCP 配置结构无效。请更新应用后重试。');
  }
  return { version: 1, servers: value.servers.map(serverOf) };
}

function serverOf(raw: unknown): McpServerRow {
  const value = recordOf(raw);
  const common = commonOf(value);
  if (value.transport === 'stdio' && typeof value.command === 'string') {
    const args = sequenceSummaryOf(value.args);
    return {
      ...common,
      transport: 'stdio',
      command: value.command,
      ...(args === undefined ? {} : { args }),
      ...(typeof value.cwd === 'string' ? { cwd: value.cwd } : {}),
      ...summaryMapField('env', value.env),
    };
  }
  if (value.transport === 'streamable-http' && configuredSummaryOf(value.url) !== undefined) {
    return {
      ...common,
      transport: 'streamable-http',
      url: { configured: true },
      ...(summaryOf(value.bearer) === undefined ? {} : { bearer: summaryOf(value.bearer) }),
      ...summaryMapField('headers', value.headers),
      ...(typeof value.allowInsecureHttp === 'boolean'
        ? { allowInsecureHttp: value.allowInsecureHttp }
        : {}),
    };
  }
  throw new Error('后台返回了无法识别的 MCP 服务器。');
}

function commonOf(value: Record<string, unknown>): McpServerBase {
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.enabled !== 'boolean' ||
    (value.toolApproval !== 'ask' && value.toolApproval !== 'trusted')
  ) {
    throw new Error('后台返回的 MCP 服务器字段不完整。');
  }
  return {
    id: value.id,
    name: value.name,
    enabled: value.enabled,
    toolApproval: value.toolApproval,
    ...(typeof value.connectTimeoutMs === 'number'
      ? { connectTimeoutMs: value.connectTimeoutMs }
      : {}),
    ...(typeof value.callTimeoutMs === 'number' ? { callTimeoutMs: value.callTimeoutMs } : {}),
  };
}

function summaryMapField(key: 'env' | 'headers', raw: unknown) {
  const value = optionalRecordOf(raw);
  if (value === undefined) {
    return {};
  }
  return {
    [key]: Object.fromEntries(Object.entries(value).map(([name, item]) => [name, summaryOf(item)])),
  };
}

function summaryOf(raw: unknown): McpSecretSummary | undefined {
  const value = optionalRecordOf(raw);
  if (value?.configured !== true || (value.source !== 'environment' && value.source !== 'stored')) {
    return undefined;
  }
  return {
    configured: true,
    source: value.source,
    ...(typeof value.name === 'string' ? { name: value.name } : {}),
  };
}

function configuredSummaryOf(raw: unknown): McpConfiguredSummary | undefined {
  return optionalRecordOf(raw)?.configured === true ? { configured: true } : undefined;
}

function sequenceSummaryOf(raw: unknown): McpSequenceSummary | undefined {
  const value = optionalRecordOf(raw);
  return value?.configured === true && typeof value.count === 'number'
    ? { configured: true, count: value.count }
    : undefined;
}

function testResultOf(raw: unknown): McpTestResult {
  const value = recordOf(raw);
  return {
    ok: value.ok === true,
    servers: Array.isArray(value.servers) ? (value.servers as McpTestResult['servers']) : [],
    diagnostics: Array.isArray(value.diagnostics)
      ? (value.diagnostics as McpTestResult['diagnostics'])
      : [],
  };
}

function recordOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('后台返回的数据不是对象。');
  }
  return raw as Record<string, unknown>;
}

function optionalRecordOf(raw: unknown): Record<string, unknown> | undefined {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}
