import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import {
  controlContribution,
  type PluginDataScopeHandle,
  type PluginIdentity,
} from '@topos/plugin-node-api';

import { withHost } from '@host-test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@host-test/synthetic-plugin.js';

const OWNER: PluginIdentity = {
  id: '@fixture/scope-owner',
  version: '1.0.0',
  generation: 1,
};

describe('通用 plugin.call user scope Wire', () => {
  it('首次 control 调用打开 owner scope，调用与 Host 收场都使用同一 handle', async () => {
    const registry = createPluginContributionRegistry();
    let opened: PluginDataScopeHandle | undefined;
    let closed = 0;
    registry.register(OWNER, 'lifecycle', 'fixture-user', {
      openUser(context: { readonly scope: PluginDataScopeHandle }) {
        opened = context.scope;
        return { close: () => void (closed += 1) };
      },
    });
    registry.register(
      OWNER,
      'control',
      'fixture.scope.read',
      controlContribution(
        ['fixture.scope.read'],
        async (context) => {
          if (context.userScope === undefined || context.userScope !== opened) {
            throw new Error('control 未取得 owner lifecycle 的同一 user scope');
          }
          return context.userScope.assertActive();
        },
        { dataScope: 'user' },
      ),
    );
    const manifest = syntheticPluginManifest({
      id: OWNER.id,
      key: 'scope-owner',
      controls: ['fixture.scope.read'],
      lifecycles: [{ id: 'fixture-user' }],
    });

    await withHost(
      async (host) => {
        expect(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 1,
            method: 'plugin.call',
            params: {
              pluginId: OWNER.id,
              method: 'fixture.scope.read',
              params: {},
            },
          }),
        ).toMatchObject({ result: { plugin: OWNER, kind: 'user', id: 'local' } });
        expect(opened?.assertActive()).toMatchObject({ plugin: OWNER, kind: 'user' });
      },
      {
        pluginCatalog: syntheticPluginCatalog([manifest]),
        pluginContributions: registry,
      },
    );

    expect(closed).toBe(1);
    expect(() => opened?.assertActive()).toThrow();
  });
});
