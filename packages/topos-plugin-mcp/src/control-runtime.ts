import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { mcpControlIntegrationRoot, mcpUserIdOf } from './user-scope.js';
import { connectorRegistryOf, managedMcpClientFactory } from './managed-client.js';
import { readMcpConfig, setMcpServerEnabled, updateMcpConfig } from './manage.js';
import { assertManagedGeneration, managedGeneration } from './managed-session.js';
import { redactMcpConfig } from './redact.js';
import { stableJson } from './result.js';
import { openMcpRuntime } from './runtime.js';
import { recordMcpServerStatus } from './server-status.js';
import type { McpConfigDoc, McpServerConfig } from './types.js';

export function isMcpRuntimeControl(method: string): boolean {
  return method === 'mcp.test' || method === 'mcp.activate';
}

export async function handleMcpRuntimeControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  await assertEnabled(context);
  const id = requiredString(params, 'id');
  const root = mcpControlIntegrationRoot(context);
  const generation = managedGeneration(root, id);
  const testedServer = await configuredServer(context, id);
  const test = await testConfiguredServer(context, testedServer, generation);
  await recordMcpServerStatus(requiredRuntime(context).docs, root, testedServer, test);
  if (method === 'mcp.test') {
    return test;
  }
  if (!test.ok) {
    return { test, config: redactMcpConfig(await readConfig(context)) };
  }
  const runtime = requiredRuntime(context);
  const config = await updateMcpConfig(
    runtime.docs,
    (current) => {
      assertManagedGeneration(root, id, generation);
      return enableTestedMcpServer(current, testedServer);
    },
    mcpUserIdOf(context),
  );
  return { test, config: redactMcpConfig(config) };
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
    throw new ControlError(
      'MCP_CONFIG_CHANGED',
      '连接测试期间服务配置已发生变化。为避免启用未经验证的配置，本次启用已取消；请重新测试。',
    );
  }
  return setMcpServerEnabled(current, testedServer.id, true);
}

async function testConfiguredServer(
  context: PluginControlContext,
  server: McpServerConfig,
  generation: number,
) {
  const workspaceRoot = await selectedWorkspaceRoot(context);
  const root = mcpControlIntegrationRoot(context);
  // 连接测试要把服务器的全部工具连说明一起列出来，因此固定按 eager 打开。
  const runtime = await openMcpRuntime(
    {
      version: 1,
      servers: [{ ...server, enabled: true }],
    },
    {
      workspaceRoot,
      listAllTools: true,
      environment: context.environment ?? {},
      clientFactory: managedMcpClientFactory(
        context,
        connectorRegistryOf(context),
        root,
        true,
        generation,
      ),
    },
  );
  try {
    return {
      ok: runtime.servers.length === 1,
      servers: runtime.servers,
      tools: runtime.tools.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
      diagnostics: runtime.diagnostics,
    };
  } finally {
    await runtime.close();
  }
}

async function assertEnabled(context: PluginControlContext): Promise<void> {
  if ((await context.capabilities?.isEnabled('mcp')) === false) {
    throw new ControlError(
      'CAPABILITY_DISABLED',
      'MCP 能力当前已停用，无法测试连接。请先在「插件」页启用 MCP，再重新测试。',
    );
  }
}

async function configuredServer(
  context: PluginControlContext,
  id: string,
): Promise<McpServerConfig> {
  const server = (await readConfig(context)).servers.find((item) => item.id === id);
  if (server === undefined) {
    throw notFound(id);
  }
  return server;
}

async function selectedWorkspaceRoot(context: PluginControlContext): Promise<string> {
  if (context.workspaceId === undefined || context.workspace === undefined) {
    throw new ControlError(
      'WORKSPACE_REQUIRED',
      '测试 stdio 服务器前需要先选择工作空间，以确定缺省工作目录。',
      { rpcCode: -32602 },
    );
  }
  return context.workspace.rootOf(context.workspaceId);
}

function requiredRuntime(context: PluginControlContext) {
  if (context.runtime === undefined) {
    throw new Error('MCP 配置存储不可用。');
  }
  return context.runtime;
}

function readConfig(context: PluginControlContext): Promise<McpConfigDoc> {
  return readMcpConfig(requiredRuntime(context).docs);
}

function notFound(id: string): ControlError {
  return new ControlError('MCP_SERVER_NOT_FOUND', `没有 id 为 ${id} 的 MCP 服务器。`, {
    rpcCode: -32602,
  });
}
