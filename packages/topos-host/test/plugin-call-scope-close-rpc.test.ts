import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { controlContribution } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as dataScopes from '@/plugin-data-scopes.js';
import { dispatchControl } from '@/control.js';
import { disposeTestHost } from '@test/support.js';
import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const OWNER = { id: '@fixture/close-owner', version: '1.0.0', generation: 1 };
const MANIFEST = syntheticPluginManifest({
  id: OWNER.id,
  key: 'close-owner',
  controls: ['fixture.read'],
  lifecycles: [{ id: 'fixture-user' }],
});

afterEach(() => vi.restoreAllMocks());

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

    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-scope-close-'));
    const host = new ToposHost({
      home,
      env: {},
      pluginContributions: registry,
      deferPluginBackgroundServices: true,
    });
    installPluginCatalog(host, syntheticPluginCatalog([MANIFEST]));
    // 模块加载后再替换入口，避免循环导入时的部分 mock 未接入真实调用。
    const user = (await dataScopes.openHostPluginUserScope(host))!;
    const closedAtBarrier = vi.fn();
    vi.spyOn(dataScopes, 'openHostPluginUserScope').mockResolvedValue({
      ...user,
      async readyScopeOf(pluginId: string) {
        const ready = await user.readyScopeOf(pluginId);
        await dataScopes.closeHostPluginDataScopes(host);
        closedAtBarrier();
        return ready;
      },
    });
    try {
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.call',
          params: { pluginId: OWNER.id, method: 'fixture.read', params: {} },
        }),
      ).toMatchObject({ error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } } });
      expect(closedAtBarrier).toHaveBeenCalledOnce();
      expect(handlerCalls).toBe(0);
    } finally {
      await disposeTestHost(host, home);
    }
  });
});
