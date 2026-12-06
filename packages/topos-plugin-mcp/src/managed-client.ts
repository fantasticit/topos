import { mkdir } from 'node:fs/promises';

import type { PluginControlContext, PluginExtensionSlotAccess } from '@topos/plugin-node-api';

import { MCP_CONNECTOR_SLOT } from './connector-slot.js';
import { createMcpConnectorRegistry } from './connectors/registry.js';
import { isMcpConnectorProvider } from './connectors/registry.js';
import { createSdkMcpClient } from './sdk-client.js';
import type { McpClientFactory } from './sdk-client.js';
import { readMcpConfig } from './manage.js';
import { assertManagedGeneration, openManagedSession } from './managed-session.js';
import { stableJson } from './result.js';
import type { McpServerConfig } from './types.js';

export type McpConnectorRegistry = ReturnType<typeof createMcpConnectorRegistry>;

export interface McpPlatformContext {
  readonly runtime?: PluginControlContext['runtime'];
  readonly extensionSlots?: PluginExtensionSlotAccess | undefined;
}

export function connectorRegistryOf(context: McpPlatformContext): McpConnectorRegistry {
  const registry = createMcpConnectorRegistry();
  for (const consumer of context.extensionSlots?.consumers(MCP_CONNECTOR_SLOT) ?? []) {
    const provider = consumer.value();
    if (!isMcpConnectorProvider(provider)) {
      throw new Error(`插件 ${consumer.owner.id} 注册了无效的 MCP 连接器。`);
    }
    registry.register(consumer.owner.id, provider);
  }
  return registry;
}

export function managedConnectorDraft(
  registry: McpConnectorRegistry,
  provider: string,
  fields: Record<string, unknown>,
) {
  const entry = registry.get(provider);
  if (!entry?.createDraft) {
    throw new Error('此外部连接器不支持配置接入。');
  }
  return entry.createDraft(fields);
}

export function managedMcpClientFactory(
  context: McpPlatformContext,
  registry: McpConnectorRegistry,
  credentialRoot: string,
  allowDisabled = false,
  generation?: number,
): McpClientFactory {
  const docs = context.runtime?.docs;
  if (docs === undefined) {
    throw new Error('MCP 配置存储不可用。');
  }
  return async (server, options) => {
    if (server.transport !== 'stdio' || !server.command.startsWith('topos-managed:')) {
      return createSdkMcpClient(server, { ...options, oauth: { docs, root: credentialRoot } });
    }
    const provider = registry.byCommand(server.command);
    if (!provider) {
      throw new Error('连接器未安装或已停用。');
    }
    return openManagedSession(credentialRoot, server, options, async (config, current) => {
      if (generation !== undefined) {
        assertManagedGeneration(credentialRoot, config.id, generation);
      }
      const saved = (await readMcpConfig(docs)).servers.find((one) => one.id === config.id);
      if (
        !saved ||
        (!allowDisabled && !saved.enabled) ||
        stableJson({ ...saved, enabled: true }) !== stableJson({ ...config, enabled: true }) ||
        registry.get(provider.definition.id) !== provider
      ) {
        throw new Error('连接器配置或提供方已变化，请重新连接。');
      }
      current.signal?.throwIfAborted();
      await mkdir(credentialRoot, { recursive: true, mode: 0o700 });
      if (provider.openClient) {
        return provider.openClient(credentialRoot, config, current);
      }
      await provider.preflight?.(config, current);
      return createSdkMcpClient(resolveManagedConnector(registry, config, credentialRoot), current);
    });
  };
}

function resolveManagedConnector(
  registry: McpConnectorRegistry,
  server: McpServerConfig,
  root: string,
): McpServerConfig {
  if (server.transport !== 'stdio' || !server.command.startsWith('topos-managed:')) {
    return server;
  }
  const provider = registry.byCommand(server.command);
  if (!provider) {
    throw new Error('连接器未安装或已停用。');
  }
  return provider.resolve?.(server, root, 'Topos') ?? server;
}
