import { join } from 'node:path';
import {
  readMcpConfig,
  updateMcpConfig,
  upsertMcpServer,
  setMcpServerEnabled,
  stableJson,
} from '@topos/plugin-mcp';
import type { McpConnectorProvider } from '@topos/plugin-mcp/connectors';
import type { ToposHost } from '../host.js';
import { readDisabledCapabilities } from '../capability-state.js';
import { capabilityBlocksOf, capabilityEnabledSet } from '../host-capabilities.js';
import { managedControl } from '../connectors/managed-control.js';
import {
  closeManagedSessions,
  managedGeneration,
  assertManagedGeneration,
} from '../connectors/managed-session.js';
import { connectorState } from './state.js';
export async function handleConnectorSetup(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const state = connectorState(host);
  const id = String(params.provider);
  const provider = state.registry.get(id);
  const current = state.setups.get(id);
  if (method === 'mcp.connector-status') {
    return state.terminal.get(id) ?? current?.status() ?? null;
  }
  if (method === 'mcp.connector-cancel') {
    await current?.cancel(String(params.id));
    return state.terminal.get(id) ?? current?.status() ?? null;
  }
  if (method !== 'mcp.connector-connect') {
    throw new Error('未知的连接器操作。');
  }
  if (!provider) {
    throw new Error('连接器未安装或已停用。');
  }
  return managedControl(host, () => start(host, provider));
}
async function assertEnabled(host: ToposHost, provider: McpConnectorProvider): Promise<void> {
  if (
    connectorState(host).disposed ||
    connectorState(host).registry.get(provider.definition.id) !== provider
  ) {
    throw new Error('连接器已停用或应用已关闭。');
  }
  if (
    !capabilityEnabledSet({
      blocks: capabilityBlocksOf(host),
      env: host.env,
      disabled: await readDisabledCapabilities(host.process.docs),
    }).has('mcp')
  ) {
    throw new Error('外部工具能力已停用，请启用后重新连接。');
  }
}
async function start(host: ToposHost, provider: McpConnectorProvider) {
  await assertEnabled(host, provider);
  if (!provider.createSetup) {
    throw new Error('此连接器需要先保存配置再检测授权。');
  }
  const state = connectorState(host);
  const current = state.setups.get(provider.definition.id);
  const prior = current?.status();
  if (prior) {
    await current?.cancel(prior.id);
  }
  const root = join(host.process.home, 'users', host.userId, 'integrations');
  const id = provider.definition.serverIds[0];
  if (!id) {
    throw new Error('连接器未声明配置标识。');
  }
  const generation = managedGeneration(root, id);
  const original = (await readMcpConfig(host.process.docs)).servers.find((one) => one.id === id);
  const setup = provider.createSetup(root, (draft, signal, commit) =>
    managedControl(host.process.docs, async () => {
      signal.throwIfAborted();
      await assertEnabled(host, provider);
      if (draft.id !== id) {
        throw new Error('授权结果的配置标识与连接器声明不一致。');
      }
      assertManagedGeneration(root, id, generation);
      await closeManagedSessions(root, id);
      await updateMcpConfig(host.process.docs, (config) => {
        signal.throwIfAborted();
        if (state.registry.get(provider.definition.id) !== provider || state.disposed) {
          throw new Error('连接器已停用。');
        }
        const saved = config.servers.find((one) => one.id === id);
        if (stableJson(saved ?? null) !== stableJson(original ?? null)) {
          throw new Error('连接器配置已变化，请重新连接。');
        }
        commit();
        return setMcpServerEnabled(upsertMcpServer(config, draft), id, true);
      });
      if (original) {
        await provider.cleanup?.(root, original).catch(() => undefined);
      }
    }),
  );
  await assertEnabled(host, provider);
  state.terminal.delete(provider.definition.id);
  state.setups.set(provider.definition.id, setup);
  return setup.start();
}
