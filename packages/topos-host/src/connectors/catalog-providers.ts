import { assertConnectorProvider } from '@topos/plugin-assistant-channels';
import { materializePluginSlots } from '@topos/plugin-runtime';

import type { ToposHost } from '../host.js';
import type { ConnectorProviderContribution } from './plugin-providers.js';

const CONNECTOR_SLOT = '@topos/plugin-assistant-channels.connectors';

/** 从通用 catalog 槽读取提供方；Host 不持有任何具体消息通道实现。 */
export function installedConnectorProviders(
  host: ToposHost,
): readonly ConnectorProviderContribution[] {
  const slot = materializePluginSlots(host.pluginContributions).find(
    (candidate) => candidate.id === CONNECTOR_SLOT,
  );
  return Object.freeze(
    (slot?.consumers ?? []).map((consumer) => {
      assertConnectorProvider(consumer.value);
      return { pluginId: consumer.plugin.id, provider: consumer.value };
    }),
  );
}
