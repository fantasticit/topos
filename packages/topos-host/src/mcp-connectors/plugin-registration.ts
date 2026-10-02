import { join } from 'node:path';
import type { KernelPluginRegistry, KernelPluginPackage } from '@topos/core';
import type { McpConnectorProvider, McpConnectorRegistry } from '@topos/plugin-mcp/connectors';
import { readMcpConfig } from '@topos/plugin-mcp';
import type { ToposHost } from '../host.js';
import { connectorState } from './state.js';
import { closeManagedSessions } from '../connectors/managed-session.js';
export interface McpConnectorContribution {
  readonly pluginId: string;
  readonly provider: McpConnectorProvider;
}
export function withMcpConnectorRegistry(
  base: KernelPluginRegistry,
  pluginId: string,
  round: McpConnectorContribution[],
): KernelPluginRegistry & McpConnectorRegistry {
  /*
   * 显式转发公开面，不把 core 用于“按包重绑定”的私有符号复制出来。若直接
   * `Object.assign(base, ...)`，加载器会沿私有符号换回一张纯 KernelPluginRegistry，
   * 插件拿到的对象便没有 addMcpConnector；此前外层消息通道代理偶然挡住了该符号，
   * 删除那层代理后这个隐含依赖才暴露。
   */
  return {
    addToolExtension: (extension) => base.addToolExtension(extension),
    addPromptDirectory: (directory) => base.addPromptDirectory(directory),
    addModelVisibleEvent: (type, project) => base.addModelVisibleEvent(type, project),
    addRunInterceptor: (interceptor) => base.addRunInterceptor(interceptor),
    addSlashCommand: (command) => base.addSlashCommand(command),
    addExpertSource: (source) => base.addExpertSource(source),
    addMcpConnector(provider: McpConnectorProvider) {
      round.push({ pluginId, provider });
    },
  };
}
export function acceptMcpConnectors(
  host: ToposHost,
  round: readonly McpConnectorContribution[],
  packages: readonly KernelPluginPackage[],
  notice: (line: string) => void,
): void {
  const loaded = new Map(packages.map((pkg) => [pkg.manifest.id, pkg]));
  const state = connectorState(host);
  for (const { pluginId, provider } of round) {
    if (!loaded.get(pluginId)?.manifest.registers.mcpConnectors?.includes(provider.definition.id)) {
      continue;
    }
    try {
      const release = state.registry.register(pluginId, provider);
      state.releases.set(pluginId, [...(state.releases.get(pluginId) ?? []), release]);
    } catch (error) {
      notice(`连接器插件注册失败：${pluginId}：${String(error)}`);
    }
  }
}
export async function removeMcpConnectors(host: ToposHost, pluginId: string): Promise<void> {
  const state = connectorState(host);
  const before = state.registry.list();
  for (const release of state.releases.get(pluginId) ?? []) {
    release();
  }
  state.releases.delete(pluginId);
  const removed = before.filter(
    (provider) => state.registry.get(provider.definition.id) !== provider,
  );
  const root = join(host.process.home, 'users', host.userId, 'integrations');
  await Promise.all(
    removed.map(async (provider) => {
      const setup = state.setups.get(provider.definition.id);
      const status = setup?.status();
      setup?.stop();
      const config = await readMcpConfig(host.process.docs);
      await Promise.all(
        config.servers
          .filter(
            (server) => server.transport === 'stdio' && provider.commands.includes(server.command),
          )
          .map((server) => closeManagedSessions(root, server.id)),
      );
      if (status) {
        await setup?.cancel(status.id);
      }
      if (status) {
        state.terminal.set(provider.definition.id, { id: status.id, phase: 'cancelled' });
      }
      state.setups.delete(provider.definition.id);
    }),
  );
}
