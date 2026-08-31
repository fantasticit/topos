import { importMcpServers } from './import.js';
import { mcpServerDraftOf } from './draft.js';
import { openMcpRuntime } from './runtime.js';
import { redactMcpConfig } from './redact.js';
import { stableJson } from './result.js';
import type { McpConfigDoc, McpServerConfig } from './types.js';
import {
  readMcpConfig,
  removeMcpServer,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
} from './manage.js';

import type { PluginControlContext, WorkspaceContext } from '@topos/core';

export class McpControlError extends Error {
  readonly rpcCode: number;
  constructor(
    readonly code: string,
    message: string,
    options: { readonly rpcCode?: number } = {},
  ) {
    super(message);
    this.name = 'McpControlError';
    this.rpcCode = options.rpcCode ?? -32000;
  }
}
interface McpControlTarget {
  readonly process: PluginControlContext['process'];
  readonly selectedWorkspaceId: string | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  workspaceOf(id: string): Promise<WorkspaceContext>;
  capabilityEnabled(id: string): boolean | Promise<boolean>;
}

function targetOf(context: PluginControlContext): McpControlTarget {
  const raw = context.adapters.host;
  const facts =
    typeof raw === 'object' && raw !== null
      ? (raw as Partial<{
          selectedWorkspaceId: string | null;
          environment: Readonly<Record<string, string | undefined>>;
          openWorkspace(id: string): Promise<WorkspaceContext>;
          capabilityEnabled(id: string): boolean | Promise<boolean>;
        }>)
      : {};
  return {
    process: context.process,
    selectedWorkspaceId: facts.selectedWorkspaceId ?? null,
    env: facts.environment ?? {},
    workspaceOf: (id) => {
      if (facts.openWorkspace === undefined) {
        throw new McpControlError(
          'PLUGIN_ADAPTER_MISSING',
          '当前宿主未提供工作区服务。请重启后台服务后重试。',
        );
      }
      return facts.openWorkspace(id);
    },
    capabilityEnabled: (id) => facts.capabilityEnabled?.(id) ?? true,
  };
}

export function runMcpControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  return handleMcp(targetOf(context), method, params);
}

export const MCP_METHODS = Object.freeze([
  'list',
  'upsert',
  'remove',
  'set-enabled',
  'test',
  'activate',
  'import',
]);

async function handleMcp(
  host: McpControlTarget,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'list') {
    return redactMcpConfig(await readMcpConfig(host.process.docs));
  }
  if (method === 'upsert') {
    return redactMcpConfig(
      await updateMcpConfig(host.process.docs, (current) =>
        upsertMcpServer(current, mcpServerDraftOf(params.server)),
      ),
    );
  }
  if (method === 'remove') {
    const id = idOf(params);
    return mutate(host, (current) => {
      if (!current.servers.some((server) => server.id === id)) {
        throw notFound(id);
      }
      return removeMcpServer(current, id);
    });
  }
  if (method === 'set-enabled') {
    const id = idOf(params);
    const enabled = booleanOf(params.enabled, 'enabled');
    if (enabled) {
      throw new McpControlError(
        'MCP_TEST_REQUIRED',
        '启用 MCP 服务前必须验证当前连接配置。请使用“测试并启用”完成连接验证。',
        { rpcCode: -32602 },
      );
    }
    return mutate(host, (current) => setMcpServerEnabled(current, id, false));
  }
  if (method === 'import') {
    return importServers(host, params);
  }
  if (method === 'test') {
    await assertMcpEnabled(host);
    return testServer(host, idOf(params));
  }
  if (method === 'activate') {
    await assertMcpEnabled(host);
    return activateServer(host, idOf(params));
  }
  throw new McpControlError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
}

async function assertMcpEnabled(host: McpControlTarget): Promise<void> {
  if (!(await host.capabilityEnabled('mcp'))) {
    throw new McpControlError(
      'CAPABILITY_DISABLED',
      'MCP 能力当前已停用，无法测试连接。请先在「插件」页启用 MCP，再重新测试。',
    );
  }
}

async function mutate(
  host: McpControlTarget,
  update: (current: McpConfigDoc) => McpConfigDoc,
): Promise<unknown> {
  return redactMcpConfig(await updateMcpConfig(host.process.docs, update));
}

async function importServers(
  host: McpControlTarget,
  params: Record<string, unknown>,
): Promise<unknown> {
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

async function testServer(host: McpControlTarget, id: string): Promise<unknown> {
  return testConfiguredServer(host, await configuredServer(host, id));
}

async function activateServer(host: McpControlTarget, id: string): Promise<unknown> {
  const testedServer = await configuredServer(host, id);
  const test = await testConfiguredServer(host, testedServer);
  if (!test.ok) {
    return { test, config: redactMcpConfig(await readMcpConfig(host.process.docs)) };
  }
  const config = await updateMcpConfig(host.process.docs, (current) =>
    enableTestedMcpServer(current, testedServer),
  );
  return { test, config: redactMcpConfig(config) };
}

async function configuredServer(host: McpControlTarget, id: string): Promise<McpServerConfig> {
  const config = await readMcpConfig(host.process.docs);
  const server = config.servers.find((item) => item.id === id);
  if (server === undefined) {
    throw notFound(id);
  }
  return server;
}

async function testConfiguredServer(host: McpControlTarget, server: McpServerConfig) {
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

export function enableTestedMcpServer(
  current: McpConfigDoc,
  testedServer: McpServerConfig,
): McpConfigDoc {
  const server = current.servers.find((item) => item.id === testedServer.id);
  if (server === undefined) {
    throw notFound(testedServer.id);
  }
  if (stableJson(server) !== stableJson(testedServer)) {
    throw new McpControlError(
      'MCP_CONFIG_CHANGED',
      '连接测试期间服务配置已发生变化。为避免启用未经验证的配置，本次启用已取消；请重新测试。',
    );
  }
  return setMcpServerEnabled(current, testedServer.id, true);
}

async function selectedWorkspace(host: McpControlTarget) {
  if (host.selectedWorkspaceId === null) {
    throw new McpControlError(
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
    throw new McpControlError('INVALID_PARAMS', 'id 必须是非空字符串。', { rpcCode: -32602 });
  }
  return id;
}

function booleanOf(raw: unknown, name: string): boolean {
  if (typeof raw !== 'boolean') {
    throw new McpControlError('INVALID_PARAMS', `${name} 必须是布尔值。`, { rpcCode: -32602 });
  }
  return raw;
}

function notFound(id: string): McpControlError {
  return new McpControlError('MCP_SERVER_NOT_FOUND', `没有 id 为 ${id} 的 MCP 服务器。`, {
    rpcCode: -32602,
  });
}
