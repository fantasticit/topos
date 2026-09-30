import type { ConnectorProvider } from '@topos/plugin-assistant-channels';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { withHost } from '@/../test/support.js';
import { connectorManagerFor } from '@/connectors/wiring.js';

it('catalog 扩展槽中的消息通道提供方进入宿主目录', async () => {
  const registry = createPluginContributionRegistry();
  const owner = { id: '@fixture/channels', version: '1.0.0', generation: 1 };
  const consumer = { id: '@fixture/provider', version: '1.0.0', generation: 1 };
  const provider: ConnectorProvider = {
    version: '1.0.0',
    definition: {
      id: 'fixture',
      name: 'Fixture',
      description: '测试消息通道',
      auth: 'credentials',
      capabilities: {
        receiveTasks: true,
        reply: true,
        sendProactive: 'supported',
        groups: false,
      },
    },
    createAdapter: () => ({
      definition: provider.definition,
      textLimit: 1000,
      authorize: async (id) => ({
        state: { id, provider: 'fixture', status: 'waiting', expiresAt: Date.now() + 1000 },
        poll: async () => ({ status: 'waiting' }),
        close: () => undefined,
      }),
      receive: async (_credential, cursor) => ({ messages: [], cursor }),
      send: async () => undefined,
    }),
  };
  registry.register(owner, 'provided-slot', '@topos/plugin-assistant-channels.connectors', {
    cardinality: 'many',
    scope: 'process',
  });
  registry.register(
    consumer,
    'consumed-slot',
    '@topos/plugin-assistant-channels.connectors',
    provider,
  );

  await withHost(
    async (host) => {
      expect((await connectorManagerFor(host).list()).catalog).toContainEqual(provider.definition);
    },
    { pluginContributions: registry },
  );
});
