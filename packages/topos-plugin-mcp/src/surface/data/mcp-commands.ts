import {
  type McpActivationResult,
  type McpConfiguredSummary,
  type McpListing,
  type McpOAuthPhase,
  type McpOAuthView,
  type McpSecretSummary,
  type McpSequenceSummary,
  type McpServerRow,
  type McpTestResult,
  type McpTestTool,
} from '@/surface/model/mcp-types.js';
import type { McpOAuthCommand } from '@/surface/model/mcp-port.js';
import type { McpServerBase } from '../model/mcp-types.js';

export interface McpControlPort {
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export async function loadMcp(port: McpControlPort): Promise<McpListing> {
  return listingOf(await port.callControl('mcp.list'));
}

export async function upsertMcp(
  port: McpControlPort,
  server: Record<string, unknown>,
): Promise<McpListing> {
  return listingOf(await port.callControl('mcp.upsert', { server }));
}

export async function removeMcp(port: McpControlPort, id: string): Promise<McpListing> {
  return listingOf(await port.callControl('mcp.remove', { id }));
}

export async function setMcpEnabled(
  port: McpControlPort,
  id: string,
  enabled: boolean,
): Promise<McpListing> {
  return listingOf(await port.callControl('mcp.set-enabled', { id, enabled }));
}

export async function testMcp(port: McpControlPort, id: string): Promise<McpTestResult> {
  return testResultOf(await port.callControl('mcp.test', { id }));
}

export async function activateMcp(port: McpControlPort, id: string): Promise<McpActivationResult> {
  const raw = recordOf(await port.callControl('mcp.activate', { id }));
  return {
    test: testResultOf(raw.test),
    config: listingOf(raw.config),
  };
}

export async function importMcp(
  port: McpControlPort,
  document: unknown,
  replace: boolean,
): Promise<{
  readonly config: McpListing;
  readonly errors: readonly { id: string; message: string }[];
}> {
  const raw = recordOf(await port.callControl('mcp.import', { document, replace }));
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

/** 授权四个动作同形：参数只有服务器标识，回来的是这台服务器当前的授权视图。 */
export async function oauthMcp(
  port: McpControlPort,
  command: McpOAuthCommand,
  id: string,
): Promise<McpOAuthView> {
  const value = recordOf(await port.callControl(`mcp.oauth-${command}`, { id }));
  if (!isOAuthPhase(value.phase)) {
    throw new Error('桌面服务返回的数据格式无效。请重新连接桌面服务后重试。');
  }
  return {
    phase: value.phase,
    ...(typeof value.url === 'string' ? { url: value.url } : {}),
    ...(typeof value.detail === 'string' ? { detail: value.detail } : {}),
  };
}

const OAUTH_PHASES: readonly string[] = [
  'none',
  'required',
  'authorized',
  'expired',
  'waiting',
  'failed',
] satisfies readonly McpOAuthPhase[];

function isOAuthPhase(raw: unknown): raw is McpOAuthPhase {
  return typeof raw === 'string' && OAUTH_PHASES.includes(raw);
}

function listingOf(raw: unknown): McpListing {
  const value = recordOf(raw);
  if (value.version !== 1 || !Array.isArray(value.servers)) {
    throw new Error('桌面服务返回的 MCP 配置无法识别。请更新应用并重新打开「插件 → MCP 服务」。');
  }
  const statuses = optionalRecordOf(value.statuses);
  const oauth = Object.entries(optionalRecordOf(value.oauth) ?? {}).flatMap(([id, phase]) =>
    isOAuthPhase(phase) ? [[id, { phase }] as const] : [],
  );
  return {
    version: 1,
    servers: value.servers.map(serverOf),
    ...(oauth.length === 0 ? {} : { oauth: Object.fromEntries(oauth) }),
    ...(statuses === undefined
      ? {}
      : {
          statuses: Object.fromEntries(
            Object.entries(statuses).map(([id, status]) => [id, testResultOf(status)]),
          ),
        }),
  };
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
  throw new Error('桌面服务返回了无法识别的 MCP 服务。请更新应用后重试。');
}

function commonOf(value: Record<string, unknown>): McpServerBase {
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.enabled !== 'boolean' ||
    (value.toolApproval !== 'ask' && value.toolApproval !== 'trusted')
  ) {
    throw new Error('桌面服务返回的 MCP 服务信息不完整。请刷新服务列表后重试。');
  }
  return {
    id: value.id,
    name: value.name,
    enabled: value.enabled,
    toolApproval: value.toolApproval,
    ...(value.toolLoading === 'eager' || value.toolLoading === 'deferred'
      ? { toolLoading: value.toolLoading }
      : {}),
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
    tools: Array.isArray(value.tools) ? value.tools.flatMap(testToolOf) : [],
    diagnostics: Array.isArray(value.diagnostics)
      ? (value.diagnostics as McpTestResult['diagnostics'])
      : [],
  };
}

function testToolOf(raw: unknown): readonly McpTestTool[] {
  const value = optionalRecordOf(raw);
  const inputSchema = optionalRecordOf(value?.inputSchema);
  if (value === undefined || typeof value.name !== 'string' || inputSchema === undefined) {
    return [];
  }
  return [
    {
      name: value.name,
      inputSchema,
      ...(typeof value.description === 'string' ? { description: value.description } : {}),
    },
  ];
}

function recordOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('桌面服务返回的数据格式无效。请重新连接桌面服务后重试。');
  }
  return raw as Record<string, unknown>;
}

function optionalRecordOf(raw: unknown): Record<string, unknown> | undefined {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined;
}
