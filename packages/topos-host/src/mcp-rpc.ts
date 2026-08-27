import {
  importMcpServers,
  mcpServerDraftOf,
  openMcpRuntime,
  readMcpConfig,
  redactMcpConfig,
  removeMcpServer,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
  type McpConfigDoc,
  type McpServerConfig,
} from '@topos/plugin-mcp';

import { HostError } from './errors.js';
import { capabilityEnabledSet } from './host-capabilities.js';
import type { ToposHost } from './host.js';
import { readDisabledCapabilities } from './capability-state.js';

export const MCP_METHODS = Object.freeze([
  'mcp.list',
  'mcp.upsert',
  'mcp.remove',
  'mcp.set-enabled',
  'mcp.test',
  'mcp.import',
]);

export async function handleMcp(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'mcp.list') {
    return redactMcpConfig(await readMcpConfig(host.process.docs));
  }
  if (method === 'mcp.upsert') {
    return redactMcpConfig(
      await updateMcpConfig(host.process.docs, (current) =>
        upsertMcpServer(current, mcpServerDraftOf(params.server)),
      ),
    );
  }
  if (method === 'mcp.remove') {
    const id = idOf(params);
    return mutate(host, (current) => {
      if (!current.servers.some((server) => server.id === id)) {
        throw notFound(id);
      }
      return removeMcpServer(current, id);
    });
  }
  if (method === 'mcp.set-enabled') {
    return mutate(host, (current) =>
      setMcpServerEnabled(current, idOf(params), booleanOf(params.enabled, 'enabled')),
    );
  }
  if (method === 'mcp.import') {
    return importServers(host, params);
  }
  if (method === 'mcp.test') {
    await assertMcpEnabled(host);
    return testServer(host, idOf(params));
  }
  throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
}

async function assertMcpEnabled(host: ToposHost): Promise<void> {
  const enabled = capabilityEnabledSet({
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  if (!enabled.has('mcp')) {
    throw new HostError(
      'CAPABILITY_DISABLED',
      'MCP 能力当前已停用，无法测试连接。请先在「插件」页启用 MCP，再重新测试。',
    );
  }
}

async function mutate(
  host: ToposHost,
  update: (current: McpConfigDoc) => McpConfigDoc,
): Promise<unknown> {
  return redactMcpConfig(await updateMcpConfig(host.process.docs, update));
}

async function importServers(host: ToposHost, params: Record<string, unknown>): Promise<unknown> {
  let errors: ReturnType<typeof importMcpServers>['errors'] = [];
  const config = await updateMcpConfig(host.process.docs, (current) => {
    const imported = importMcpServers(current, params.document, {
      replace: params.replace === true,
    });
    errors = imported.errors;
    return imported.config;
  });
  return { config: redactMcpConfig(config), errors };
}

async function testServer(host: ToposHost, id: string): Promise<unknown> {
  const config = await readMcpConfig(host.process.docs);
  const server = config.servers.find((item) => item.id === id);
  if (server === undefined) {
    throw notFound(id);
  }
  const workspace = await selectedWorkspace(host);
  const runtime = await openMcpRuntime(
    { version: 1, servers: [{ ...server, enabled: true } as McpServerConfig] },
    { workspaceRoot: workspace.scope.root, environment: host.env },
  );
  try {
    return {
      ok: runtime.servers.length === 1,
      servers: runtime.servers,
      tools: runtime.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
      diagnostics: runtime.diagnostics,
    };
  } finally {
    await runtime.close();
  }
}

async function selectedWorkspace(host: ToposHost) {
  if (host.selectedWorkspaceId === null) {
    throw new HostError(
      'WORKSPACE_REQUIRED',
      '测试 stdio 服务器前需要先选择工作空间，以确定缺省工作目录。',
      { rpcCode: -32602 },
    );
  }
  return host.workspaceOf(host.selectedWorkspaceId);
}

function idOf(params: Record<string, unknown>): string {
  const id = params.id;
  if (typeof id !== 'string' || id.trim() === '') {
    throw new HostError('INVALID_PARAMS', 'id 必须是非空字符串。', { rpcCode: -32602 });
  }
  return id;
}

function booleanOf(raw: unknown, name: string): boolean {
  if (typeof raw !== 'boolean') {
    throw new HostError('INVALID_PARAMS', `${name} 必须是布尔值。`, { rpcCode: -32602 });
  }
  return raw;
}

function notFound(id: string): HostError {
  return new HostError('MCP_SERVER_NOT_FOUND', `没有 id 为 ${id} 的 MCP 服务器。`, {
    rpcCode: -32602,
  });
}
