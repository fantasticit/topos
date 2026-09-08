import type { KernelPluginRegistry, KernelPluginPackage } from '@topos/core';
import {
  assertConnectorProvider,
  type ConnectorProvider,
  type ConnectorProviderRegistry,
} from '@topos/plugin-assistant-channels';

export interface ConnectorProviderContribution {
  readonly pluginId: string;
  readonly provider: ConnectorProvider;
}

export type ConnectorProviderListener = (
  providers: readonly ConnectorProviderContribution[],
) => void | Promise<void>;

export interface ConnectorPluginState {
  readonly providers: ConnectorProviderContribution[];
  readonly listeners: Set<ConnectorProviderListener>;
}

export function createConnectorPluginState(): ConnectorPluginState {
  return { providers: [], listeners: new Set() };
}

/** 给一个插件绑定只属于它的连接器注册面；归属由宿主写入，不接受插件自报。 */
export function connectorRegistryFor(
  base: KernelPluginRegistry,
  pluginId: string,
  round: ConnectorProviderContribution[],
): KernelPluginRegistry & ConnectorProviderRegistry {
  /*
   * 显式转发而不复制 core 私有的“重新绑定包根”符号。若把那个符号一起复制，core
   * 会在最后一步换回一张纯 KernelPluginRegistry，addConnectorProvider 随之丢失。
   */
  return {
    addToolExtension: (extension) => base.addToolExtension(extension),
    addPromptDirectory: (directory) => base.addPromptDirectory(directory),
    addModelVisibleEvent: (type, project) => base.addModelVisibleEvent(type, project),
    addRunInterceptor: (interceptor) => base.addRunInterceptor(interceptor),
    addSlashCommand: (command) => base.addSlashCommand(command),
    addExpertSource: (source) => base.addExpertSource(source),
    addConnectorProvider(provider: ConnectorProvider): void {
      assertConnectorProvider(provider);
      round.push({ pluginId, provider });
    },
  };
}

/** 只接纳清单中逐字声明、且这一轮确实加载成功的提供方。 */
export async function acceptConnectorProviders(
  state: ConnectorPluginState,
  round: readonly ConnectorProviderContribution[],
  packages: readonly KernelPluginPackage[],
  notice: (line: string) => void,
): Promise<void> {
  const loaded = new Map(packages.map((pkg) => [pkg.manifest.id, pkg]));
  for (const contribution of round) {
    const pkg = loaded.get(contribution.pluginId);
    if (pkg === undefined) {
      continue;
    }
    const providerId = contribution.provider.definition.id;
    if (!pkg.manifest.registers.connectors.includes(providerId)) {
      notice(
        `[topos-host] PLUGIN_UNDECLARED ${contribution.pluginId}：` +
          `插件注册了未在清单中声明的连接器提供方 ${providerId}，本次未启用该提供方。`,
      );
      continue;
    }
    if (
      state.providers.some(
        (one) =>
          one.pluginId === contribution.pluginId && one.provider.definition.id === providerId,
      )
    ) {
      continue;
    }
    state.providers.push(contribution);
  }
  await notifyConnectorProviders(state, notice);
}

export async function removeConnectorProviders(
  state: ConnectorPluginState,
  pluginId: string,
  notice: (line: string) => void,
): Promise<void> {
  for (let index = state.providers.length - 1; index >= 0; index -= 1) {
    if (state.providers[index]?.pluginId === pluginId) {
      state.providers.splice(index, 1);
    }
  }
  await notifyConnectorProviders(state, notice);
}

export function connectorProviderSnapshot(
  state: ConnectorPluginState,
): readonly ConnectorProviderContribution[] {
  return Object.freeze([...state.providers]);
}

export function watchConnectorProviders(
  state: ConnectorPluginState,
  listener: ConnectorProviderListener,
): () => void {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

async function notifyConnectorProviders(
  state: ConnectorPluginState,
  notice: (line: string) => void,
): Promise<void> {
  const snapshot = connectorProviderSnapshot(state);
  for (const listener of state.listeners) {
    try {
      // eslint-disable-next-line no-await-in-loop -- 生命周期切换必须按订阅顺序完成。
      await listener(snapshot);
    } catch (error) {
      notice(`[topos-host] CONNECTOR_PROVIDER_SYNC_FAILED：连接器提供方切换失败：${String(error)}`);
    }
  }
}
