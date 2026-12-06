import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { mcpControlIntegrationRoot, mcpUserIdOf } from './user-scope.js';
import { importMcpServers } from './import.js';
import {
  readMcpConfig,
  removeMcpServer,
  setMcpServerEnabled,
  updateMcpConfig,
  upsertMcpServer,
} from './manage.js';
import { closeManagedSessions } from './managed-session.js';
import { connectorRegistryOf } from './managed-client.js';
import { managedControl } from './managed-control.js';
import { deleteMcpOAuthRecord, readMcpOAuthStatuses } from './oauth-store.js';
import { redactMcpConfig } from './redact.js';
import { readMcpServerStatuses } from './server-status.js';
import { stableJson } from './result.js';
import { mcpServerDraftOf } from './draft.js';
import type { McpConfigDoc } from './types.js';

const METHODS = new Set(['mcp.list', 'mcp.upsert', 'mcp.remove', 'mcp.set-enabled', 'mcp.import']);

export function isMcpConfigControl(method: string): boolean {
  return METHODS.has(method);
}

export async function handleMcpConfigControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const runtime = context.runtime;
  if (runtime === undefined || context.userId === undefined) {
    throw new ControlError(
      'PLUGIN_RUNTIME_UNAVAILABLE',
      '当前宿主没有提供插件配置存储，无法管理 MCP 服务。',
    );
  }
  if (method === 'mcp.list') {
    const config = await readMcpConfig(runtime.docs);
    const root = mcpControlIntegrationRoot(context);
    return {
      ...redactMcpConfig(config),
      statuses: await readMcpServerStatuses(runtime.docs, root, config),
      oauth: await readMcpOAuthStatuses({ docs: runtime.docs, root }, config),
    };
  }
  return managedControl(runtime.docs, () => mutateMcpConfigControl(context, method, params));
}

async function mutateMcpConfigControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const runtime = context.runtime;
  if (runtime === undefined) {
    throw new Error('MCP 配置存储不可用。');
  }
  if (method === 'mcp.upsert') {
    const draft = mcpServerDraftOf(params.server);
    const result = await mutate(
      runtime.docs,
      (current) => upsertMcpServer(current, draft),
      mcpUserIdOf(context),
    );
    await closeManagedSessions(mcpControlIntegrationRoot(context), draft.id);
    return result;
  }
  if (method === 'mcp.remove') {
    const id = requiredString(params, 'id');
    const before = (await readMcpConfig(runtime.docs)).servers.find((server) => server.id === id);
    await closeManagedSessions(mcpControlIntegrationRoot(context), id);
    if (before !== undefined) {
      await mutate(
        runtime.docs,
        (current) => setMcpServerEnabled(current, id, false),
        mcpUserIdOf(context),
      );
      const provider =
        before.transport === 'stdio'
          ? connectorRegistryOf(context).byCommand(before.command)
          : undefined;
      await provider?.cleanup?.(mcpControlIntegrationRoot(context), before);
      await deleteMcpOAuthRecord(
        { docs: runtime.docs, root: mcpControlIntegrationRoot(context) },
        id,
      );
    }
    return mutate(runtime.docs, (current) => removeMcpServer(current, id), mcpUserIdOf(context));
  }
  if (method === 'mcp.set-enabled') {
    const id = requiredString(params, 'id');
    if (typeof params.enabled !== 'boolean') {
      throw new ControlError('INVALID_PARAMS', 'enabled 必须是布尔值。', { rpcCode: -32602 });
    }
    if (params.enabled) {
      throw new ControlError(
        'MCP_TEST_REQUIRED',
        '启用 MCP 服务前必须验证当前连接配置。请使用“测试并启用”完成连接验证。',
        { rpcCode: -32602 },
      );
    }
    const result = await mutate(
      runtime.docs,
      (current) => setMcpServerEnabled(current, id, false),
      mcpUserIdOf(context),
    );
    await closeManagedSessions(mcpControlIntegrationRoot(context), id);
    return result;
  }
  return importServers(context, params);
}

async function importServers(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<unknown> {
  const runtime = context.runtime;
  if (runtime === undefined) {
    throw new Error('MCP 配置存储不可用。');
  }
  let errors: ReturnType<typeof importMcpServers>['errors'] = [];
  let changed: string[] = [];
  const config = await updateMcpConfig(
    runtime.docs,
    (current) => {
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
    },
    mcpUserIdOf(context),
  );
  await Promise.all(
    changed.map((id) => closeManagedSessions(mcpControlIntegrationRoot(context), id)),
  );
  return { config: redactMcpConfig(config), errors };
}

async function mutate(
  docs: NonNullable<PluginControlContext['runtime']>['docs'],
  update: (current: McpConfigDoc) => McpConfigDoc,
  userId: string,
): Promise<unknown> {
  return redactMcpConfig(await updateMcpConfig(docs, update, userId));
}
