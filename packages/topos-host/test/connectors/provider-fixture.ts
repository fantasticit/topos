import type { ConnectorProvider } from '@topos/plugin-assistant-channels';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import type { ToposHost } from '@/host.js';
import { withHost } from '@/../test/support.js';

export const fixtureConnectorProvider: ConnectorProvider = {
  version: '1.0.0',
  definition: {
    id: 'fixture',
    name: 'Fixture',
    description: '测试消息通道',
    auth: 'qr',
    capabilities: {
      receiveTasks: true,
      reply: true,
      sendProactive: 'supported',
      groups: true,
    },
  },
  createAdapter: () => ({
    definition: fixtureConnectorProvider.definition,
    textLimit: 1000,
    authorize: async (id) => ({
      state: { id, provider: 'fixture', status: 'waiting', expiresAt: Date.now() + 60_000 },
      poll: async () => ({ status: 'waiting' }),
      close: () => undefined,
    }),
    receive: async (_credential, cursor) => ({ messages: [], cursor }),
    send: async () => undefined,
  }),
};

export function withFixtureConnectorHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
): Promise<T> {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/channels', version: '1.0.0', generation: 1 },
    'provided-slot',
    '@topos/plugin-assistant-channels.connectors',
    { cardinality: 'many', scope: 'process' },
  );
  registry.register(
    { id: '@fixture/provider', version: '1.0.0', generation: 1 },
    'consumed-slot',
    '@topos/plugin-assistant-channels.connectors',
    fixtureConnectorProvider,
  );
  return withHost(run, { pluginContributions: registry });
}
