import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { controlContribution } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const closeBarrier = vi.hoisted(() => ({ enabled: false }));

vi.mock('@/plugin-data-scopes.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/plugin-data-scopes.js')>();
  return {
    ...actual,
    async openHostPluginUserScope(host: Parameters<typeof actual.openHostPluginUserScope>[0]) {
      const user = await actual.openHostPluginUserScope(host);
      if (user === undefined || !closeBarrier.enabled) {
        return user;
      }
      return {
        ...user,
        async readyScopeOf(pluginId: string) {
          const ready = await user.readyScopeOf(pluginId);
          await actual.closeHostPluginDataScopes(host);
          return ready;
        },
      };
    },
  };
});

const OWNER = { id: '@fixture/close-owner', version: '1.0.0', generation: 1 };
const MANIFEST = syntheticPluginManifest({
  id: OWNER.id,
  key: 'close-owner',
  controls: ['fixture.read'],
  lifecycles: [{ id: 'fixture-user' }],
});

afterEach(() => {
  closeBarrier.enabled = false;
});

describe('plugin.call user scope 关闭竞态', () => {
  it('ready barrier 后 Host 关闭时稳定返回 unavailable 且不进入 handler', async () => {
    const registry = createPluginContributionRegistry();
    let handlerCalls = 0;
    registry.register(OWNER, 'lifecycle', 'fixture-user', {
      openUser: () => ({ close() {} }),
    });
    registry.register(
      OWNER,
      'control',
      'fixture.read',
      controlContribution(
        ['fixture.read'],
        async () => {
          handlerCalls += 1;
        },
        { dataScope: 'user' },
      ),
    );
    closeBarrier.enabled = true;

    await withHost(
      async (host) => {
        expect(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method: 'plugin.call',
            params: { pluginId: OWNER.id, method: 'fixture.read', params: {} },
          }),
        ).toMatchObject({ error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } } });
        expect(handlerCalls).toBe(0);
      },
      {
        pluginCatalog: syntheticPluginCatalog([MANIFEST]),
        pluginContributions: registry,
      },
    );
  });
});
