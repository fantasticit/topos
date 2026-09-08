import { handleMeetingSetup } from './connectors/tencent-meeting/rpc.js';
import { clearMeetingProfile, meetingProfile } from './connectors/tencent-meeting/client.js';
import { clearLarkProfile } from './connectors/lark-cli/cleanup.js';
import { larkProfile } from './connectors/lark-cli/client.js';
import { handleLarkSetup } from './connectors/lark-cli/rpc.js';
import { managedControl, oauthCredentialPath } from './connectors/managed-control.js';
import { join } from 'node:path';
import { managedConnectorDraft, managedMcpClientFactory } from './connectors/managed-tools.js';
import { rm } from 'node:fs/promises';
import {
  closeManagedSessions,
  managedGeneration,
  assertManagedGeneration,
} from './connectors/managed-session.js';
import {
  importMcpServers,
  mcpServerDraftOf,
  openMcpRuntime,
  readMcpConfig,
  redactMcpConfig,
  removeMcpServer,
  setMcpServerEnabled,
  stableJson,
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
  'mcp.tencent-meeting-connect',
  'mcp.tencent-meeting-status',
  'mcp.tencent-meeting-cancel',
  'mcp.feishu-connect',
  'mcp.feishu-status',
  'mcp.feishu-cancel',
  'mcp.list',
  'mcp.upsert',
  'mcp.remove',
  'mcp.set-enabled',
  'mcp.test',
  'mcp.activate',
  'mcp.import',
  'mcp.configure-managed',
]);

const MUTATIONS = new Set([
  'mcp.configure-managed',
  'mcp.upsert',
  'mcp.remove',
  'mcp.set-enabled',
  'mcp.import',
]);

export function handleMcp(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const action = () => dispatchMcp(host, method, params);
  return MUTATIONS.has(method) ? managedControl(host.process.docs, action) : action();
}

async function dispatchMcp(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method.startsWith('mcp.tencent-meeting-')) {
    if (method === 'mcp.tencent-meeting-connect') {
      await assertMcpEnabled(host);
    }
    return handleMeetingSetup(host, method, params);
  }
  if (method.startsWith('mcp.feishu-')) {
    if (method === 'mcp.feishu-connect') {
      await assertMcpEnabled(host);
    }
    return handleLarkSetup(host, method, params);
  }
  if (method === 'mcp.list') {
    return redactMcpConfig(await readMcpConfig(host.process.docs));
  }
  if (method === 'mcp.configure-managed') {
    await assertMcpEnabled(host);
    const fields =
      typeof params.fields === 'object' && params.fields !== null
        ? (params.fields as Record<string, unknown>)
        : {};
    const draft = managedConnectorDraft(String(params.provider), fields);
    return redactMcpConfig(
      await updateMcpConfig(host.process.docs, (current) => {
        if (current.servers.some((server) => server.id === draft.id)) {
          throw new Error('此连接器已配置，请在管理页面编辑或重新连接。');
        }
        return upsertMcpServer(current, draft);
      }),
    );
  }
  if (method === 'mcp.upsert') {
    const draft = mcpServerDraftOf(params.server);
    const result = redactMcpConfig(
      await updateMcpConfig(host.process.docs, (current) => upsertMcpServer(current, draft)),
    );
    await closeManagedSessions(
      join(host.process.home, 'users', host.userId, 'integrations'),
      draft.id,
    );
    return result;
  }
  if (method === 'mcp.remove') {
    return removeServer(host, params);
  }
  if (method === 'mcp.set-enabled') {
    const id = idOf(params);
    const enabled = booleanOf(params.enabled, 'enabled');
    if (enabled) {
      throw new HostError(
        'MCP_TEST_REQUIRED',
        '启用 MCP 服务前必须验证当前连接配置。请使用“测试并启用”完成连接验证。',
        { rpcCode: -32602 },
      );
    }
    const result = await mutate(host, (current) => setMcpServerEnabled(current, id, false));
    await closeManagedSessions(join(host.process.home, 'users', host.userId, 'integrations'), id);
    return result;
  }
  if (method === 'mcp.import') {
    return importServers(host, params);
  }
  if (method === 'mcp.test') {
    await assertMcpEnabled(host);
    return testServer(host, idOf(params));
  }
  if (method === 'mcp.activate') {
    await assertMcpEnabled(host);
    return activateServer(host, idOf(params));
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
  let changed: string[] = [];
  const config = await updateMcpConfig(host.process.docs, (current) => {
    const imported = importMcpServers(current, params.document, {
      replace: params.replace === true,
    });
    errors = imported.errors;
    changed = current.servers
      .filter(
        (server) =>
          stableJson(server) !==
          stableJson(imported.config.servers.find((next) => next.id === server.id)),
      )
      .map((server) => server.id);
    return imported.config;
  });
  const root = join(host.process.home, 'users', host.userId, 'integrations');
  await Promise.all(changed.map((id) => closeManagedSessions(root, id)));
  return { config: redactMcpConfig(config), errors };
}

async function testServer(host: ToposHost, id: string): Promise<unknown> {
  const generation = managedGeneration(integrationRoot(host), id);
  return testConfiguredServer(host, await configuredServer(host, id), generation);
}

async function activateServer(host: ToposHost, id: string): Promise<unknown> {
  const generation = managedGeneration(integrationRoot(host), id);
  const testedServer = await configuredServer(host, id);
  const test = await testConfiguredServer(host, testedServer, generation);
  if (!test.ok) {
    return { test, config: redactMcpConfig(await readMcpConfig(host.process.docs)) };
  }
  const config = await managedControl(host.process.docs, () =>
    updateMcpConfig(host.process.docs, (current) => {
      assertManagedGeneration(integrationRoot(host), id, generation);
      return enableTestedMcpServer(current, testedServer);
    }),
  );
  return { test, config: redactMcpConfig(config) };
}

async function configuredServer(host: ToposHost, id: string): Promise<McpServerConfig> {
  const config = await readMcpConfig(host.process.docs);
  const server = config.servers.find((item) => item.id === id);
  if (server === undefined) {
    throw notFound(id);
  }
  return server;
}

function integrationRoot(host: ToposHost): string {
  return join(host.process.home, 'users', host.userId, 'integrations');
}

async function testConfiguredServer(host: ToposHost, server: McpServerConfig, generation: number) {
  const workspace = await selectedWorkspace(host);
  const runtime = await openMcpRuntime(
    { version: 1, servers: [{ ...server, enabled: true } as McpServerConfig] },
    {
      workspaceRoot: workspace.scope.root,
      environment: host.env,
      clientFactory: managedMcpClientFactory(
        join(host.process.home, 'users', host.userId, 'integrations'),
        host.process.docs,
        true,
        generation,
      ),
    },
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
    throw new HostError(
      'MCP_CONFIG_CHANGED',
      '连接测试期间服务配置已发生变化。为避免启用未经验证的配置，本次启用已取消；请重新测试。',
    );
  }
  return setMcpServerEnabled(current, testedServer.id, true);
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

async function removeServer(host: ToposHost, params: Record<string, unknown>): Promise<unknown> {
  const id = idOf(params);
  const before = (await readMcpConfig(host.process.docs)).servers.find((one) => one.id === id);
  if (before?.transport === 'stdio' && before.command === 'topos-managed:feishu-cli') {
    await closeManagedSessions(integrationRoot(host), id);
    await mutate(host, (current) => setMcpServerEnabled(current, id, false));
    await clearLarkProfile(integrationRoot(host), larkProfile(before));
  }
  const result = await mutate(host, (current) => {
    if (!current.servers.some((server) => server.id === id)) {
      throw notFound(id);
    }
    return removeMcpServer(current, id);
  });
  const root = join(host.process.home, 'users', host.userId, 'integrations');
  await closeManagedSessions(root, id);
  if (before?.transport === 'stdio' && before.command === 'topos-managed:tencent-meeting') {
    await clearMeetingProfile(root, meetingProfile(before));
  }
  if (
    before?.transport === 'stdio' &&
    ['topos-managed:canva', 'topos-managed:notion'].includes(before.command)
  ) {
    const provider = before.command === 'topos-managed:notion' ? 'notion' : 'canva';
    await rm(oauthCredentialPath(root, provider, id), { recursive: true, force: true });
  }
  return result;
}
