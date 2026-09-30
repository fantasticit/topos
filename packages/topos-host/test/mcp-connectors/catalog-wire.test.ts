import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { connectorState } from '@/mcp-connectors/state.js';
import { tempHome } from '@/../test/support.js';

describe('MCP 连接器 catalog 装配', () => {
  it('从通用扩展槽注册提供方并保留插件所有者', async () => {
    const registry = createPluginContributionRegistry();
    const slotOwner = { id: '@fixture/mcp', version: '1.0.0', generation: 1 };
    const providerOwner = { id: '@fixture/connector', version: '1.0.0', generation: 1 };
    const provider = {
      definition: {
        id: 'fixture',
        name: 'Fixture',
        description: '测试连接器',
        serverIds: ['fixture-server'],
        setup: {
          kind: 'credentials' as const,
          introduction: '填写测试凭据。',
          fields: [{ key: 'token', label: '令牌' }] as const,
        },
      },
      commands: ['fixture:connect'],
      createDraft: () => ({
        id: 'fixture-server',
        name: 'Fixture',
        transport: 'stdio' as const,
        command: 'fixture:connect',
      }),
    };
    registry.register(slotOwner, 'provided-slot', '@topos/plugin-mcp.connectors', {
      cardinality: 'many',
      scope: 'process',
    });
    registry.register(providerOwner, 'consumed-slot', '@topos/plugin-mcp.connectors', provider);
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {}, pluginContributions: registry });

    expect(connectorState(host).registry.get('fixture')).toBe(provider);
    expect(connectorState(host).releases.has(providerOwner.id)).toBe(true);
    host.dispose();
  });
});
