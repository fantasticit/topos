import { mkdir } from 'node:fs/promises';
import {
  createSdkMcpClient,
  readMcpConfig,
  stableJson,
  type McpClientFactory,
  type McpServerConfig,
} from '@topos/plugin-mcp';
import { createMcpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { openManagedSession, assertManagedGeneration } from './managed-session.js';
import { BRAND_NAME } from '../brand.js';
type Registry = ReturnType<typeof createMcpConnectorRegistry>;
export function managedConnectorDraft(
  registry: Registry,
  provider: string,
  fields: Record<string, unknown>,
) {
  const entry = registry.get(provider);
  if (!entry?.createDraft) {
    throw new Error('此外部连接器不支持配置接入。');
  }
  return entry.createDraft(fields);
}
export function resolveManagedConnector(
  registry: Registry,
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
  return provider.resolve?.(server, root, BRAND_NAME) ?? server;
}
export function managedMcpClientFactory(
  registry: Registry,
  credentialRoot: string,
  docs: Parameters<typeof readMcpConfig>[0],
  allowDisabled = false,
  generation?: number,
): McpClientFactory {
  return async (server, options) => {
    if (server.transport !== 'stdio' || !server.command.startsWith('topos-managed:')) {
      return createSdkMcpClient(server, options);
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
