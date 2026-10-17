import type { PluginControlContext } from '@topos/plugin-node-api';

import { mcpControlIntegrationRoot, mcpUserIdOf } from './user-scope.js';
import type { McpConnectorProvider, McpConnectorSetup } from './connectors/types.js';
import { connectorRegistryOf, managedConnectorDraft } from './managed-client.js';
import { managedControl } from './managed-control.js';
import { readMcpConfig, setMcpServerEnabled, updateMcpConfig, upsertMcpServer } from './manage.js';
import {
  assertManagedGeneration,
  closeManagedSessions,
  managedGeneration,
} from './managed-session.js';
import { redactMcpConfig } from './redact.js';
import { stableJson } from './result.js';

interface ConnectorState {
  setups: Map<string, McpConnectorSetup>;
}

const states = new WeakMap<object, ConnectorState>();

export function isMcpConnectorControl(method: string): boolean {
  return (
    method === 'mcp.connectors' ||
    method.startsWith('mcp.connector-') ||
    method === 'mcp.configure-managed'
  );
}

export async function handleMcpConnectorControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const registry = connectorRegistryOf(context);
  if (method === 'mcp.connectors') {
    return registry
      .list()
      .filter((provider) => provider.definition.listed !== false)
      .map((provider) => provider.definition);
  }
  const providerId = String(params.provider);
  if (method === 'mcp.configure-managed') {
    await assertEnabled(context);
    const fields = isRecord(params.fields) ? params.fields : {};
    const draft = managedConnectorDraft(registry, providerId, fields);
    const runtime = requiredRuntime(context);
    return managedControl(runtime.docs, async () =>
      redactMcpConfig(
        await updateMcpConfig(
          runtime.docs,
          (current) => {
            if (current.servers.some((server) => server.id === draft.id)) {
              throw new Error('此连接器已配置，请在管理页面编辑或重新连接。');
            }
            return upsertMcpServer(current, draft);
          },
          mcpUserIdOf(context),
        ),
      ),
    );
  }
  return handleSetup(context, method, providerId, params);
}

async function handleSetup(
  context: PluginControlContext,
  method: string,
  providerId: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const state = stateOf(context);
  const current = state.setups.get(providerId);
  if (method === 'mcp.connector-status') {
    return current?.status() ?? null;
  }
  if (method === 'mcp.connector-cancel') {
    await current?.cancel(String(params.id));
    return current?.status() ?? null;
  }
  if (method !== 'mcp.connector-connect') {
    throw new Error('未知的连接器操作。');
  }
  const provider = connectorRegistryOf(context).get(providerId);
  if (!provider) {
    throw new Error('连接器未安装或已停用。');
  }
  return managedControl(requiredRuntime(context), () => startSetup(context, provider, state));
}

async function startSetup(
  context: PluginControlContext,
  provider: McpConnectorProvider,
  state: ConnectorState,
) {
  await assertProviderEnabled(context, provider);
  if (!provider.createSetup) {
    throw new Error('此连接器需要先保存配置再检测授权。');
  }
  const current = state.setups.get(provider.definition.id);
  const prior = current?.status();
  if (prior) {
    await current?.cancel(prior.id);
  }
  const root = mcpControlIntegrationRoot(context);
  const id = provider.definition.serverIds[0];
  if (!id) {
    throw new Error('连接器未声明配置标识。');
  }
  const generation = managedGeneration(root, id);
  const docs = requiredRuntime(context).docs;
  const original = (await readMcpConfig(docs)).servers.find((server) => server.id === id);
  const setup = provider.createSetup(root, (draft, signal, commit) =>
    managedControl(docs, async () => {
      signal.throwIfAborted();
      await assertProviderEnabled(context, provider);
      if (draft.id !== id) {
        throw new Error('授权结果的配置标识与连接器声明不一致。');
      }
      assertManagedGeneration(root, id, generation);
      await closeManagedSessions(root, id);
      await updateMcpConfig(
        docs,
        (config) => {
          signal.throwIfAborted();
          if (connectorRegistryOf(context).get(provider.definition.id) !== provider) {
            throw new Error('连接器已停用。');
          }
          const saved = config.servers.find((server) => server.id === id);
          if (stableJson(saved ?? null) !== stableJson(original ?? null)) {
            throw new Error('连接器配置已变化，请重新连接。');
          }
          commit();
          return setMcpServerEnabled(upsertMcpServer(config, draft), id, true);
        },
        mcpUserIdOf(context),
      );
      if (original) {
        await provider.cleanup?.(root, original).catch(() => undefined);
      }
    }),
  );
  await assertProviderEnabled(context, provider);
  state.setups.set(provider.definition.id, setup);
  return setup.start();
}

async function assertProviderEnabled(
  context: PluginControlContext,
  provider: McpConnectorProvider,
): Promise<void> {
  if (connectorRegistryOf(context).get(provider.definition.id) !== provider) {
    throw new Error('连接器已停用或应用已关闭。');
  }
  await assertEnabled(context);
}

async function assertEnabled(context: PluginControlContext): Promise<void> {
  if ((await context.capabilities?.isEnabled('mcp')) === false) {
    throw new Error('外部工具能力已停用，请启用后重新连接。');
  }
}

function stateOf(context: PluginControlContext): ConnectorState {
  const owner = requiredRuntime(context).docs;
  let state = states.get(owner);
  if (!state) {
    state = { setups: new Map() };
    states.set(owner, state);
  }
  return state;
}

function requiredRuntime(context: PluginControlContext) {
  if (context.runtime === undefined) {
    throw new Error('MCP 配置存储不可用。');
  }
  return context.runtime;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
