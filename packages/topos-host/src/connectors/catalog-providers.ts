import { assertConnectorProvider, type ConnectorProvider } from '@topos/plugin-assistant-channels';
import { materializePluginSlots } from '@topos/plugin-runtime';

import type { ToposHost } from '../host.js';
import { createFeishuAdapter, FEISHU_CHANNEL_DEFINITION } from './feishu-adapter.js';
import type { ConnectorProviderContribution } from './plugin-providers.js';

const CONNECTOR_SLOT = '@topos/plugin-assistant-channels.connectors';
const feishuProviders = new WeakMap<ToposHost, ConnectorProvider>();

function legacyFeishuProvider(host: ToposHost): ConnectorProvider {
  let provider = feishuProviders.get(host);
  if (provider === undefined) {
    provider = {
      version: '1.0.0',
      definition: FEISHU_CHANNEL_DEFINITION,
      createAdapter: () => createFeishuAdapter(host.process.docs, host.userId),
    };
    feishuProviders.set(host, provider);
  }
  return provider;
}

/** 从通用 catalog 槽读取提供方；飞书迁包完成前保留一份明确记账的兼容提供方。 */
export function installedConnectorProviders(
  host: ToposHost,
): readonly ConnectorProviderContribution[] {
  const slot = materializePluginSlots(host.pluginContributions).find(
    (candidate) => candidate.id === CONNECTOR_SLOT,
  );
  const providers = (slot?.consumers ?? []).map((consumer) => {
    assertConnectorProvider(consumer.value);
    return { pluginId: consumer.plugin.id, provider: consumer.value };
  });
  if (!providers.some((one) => one.provider.definition.id === FEISHU_CHANNEL_DEFINITION.id)) {
    providers.push({ pluginId: '@topos/connector-feishu', provider: legacyFeishuProvider(host) });
  }
  return Object.freeze(providers);
}
