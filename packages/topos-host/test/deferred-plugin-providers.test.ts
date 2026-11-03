import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { backgroundServiceContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { refreshPluginBackgroundServices } from '@/plugin-enablement-rpc.js';
import { createDesktopHost } from '@/main.js';

import { syntheticPluginCatalog, syntheticPluginManifest } from '@/../test/synthetic-plugin.js';
import { waitForAuditCleanup } from '@/../test/setup-audit-cleanup.js';

describe('后台激活的插件提供方', () => {
  it('后台服务启动时能看到稍后激活的扩展槽提供方', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-provider-start-'));
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/owner', version: '0.0.1', generation: 1 };
    const provider = { id: '@fixture/provider', version: '0.0.1', generation: 1 };
    const seen: unknown[][] = [];
    registry.register(owner, 'provided-slot', 'fixture.providers', {
      cardinality: 'many',
      scope: 'process',
    });
    registry.register(
      owner,
      'background-service',
      'fixture.runtime',
      backgroundServiceContribution((context) => {
        seen.push(
          context.extensionSlots!.consumers('fixture.providers').map((lease) => lease.value()),
        );
        return { close: () => undefined };
      }),
    );
    const host = createDesktopHost(
      { home, userId: 'local' },
      {
        deferPluginBackgroundServiceStart: true,
        pluginContributions: registry,
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({
            id: owner.id,
            key: 'owner',
            backgroundServices: [{ id: 'fixture.runtime' }],
          }),
          syntheticPluginManifest({ id: provider.id, key: 'provider', requires: [owner.id] }),
        ]),
      },
    );
    try {
      registry.register(provider, 'consumed-slot', 'fixture.providers', { kind: 'available' });
      await refreshPluginBackgroundServices(host);
      expect(seen).toEqual([[{ kind: 'available' }]]);
    } finally {
      await waitForAuditCleanup();
      await host.closePluginBackgroundServices();
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('一个插件激活失败时仍启动其他已激活插件的后台服务', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-partial-activation-'));
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/owner', version: '0.0.1', generation: 1 };
    const seen: string[] = [];
    registry.register(
      owner,
      'background-service',
      'fixture.runtime',
      backgroundServiceContribution(() => {
        seen.push('started');
        return { close: () => undefined };
      }),
    );
    const host = createDesktopHost(
      { home, userId: 'local' },
      {
        deferPluginBackgroundServiceStart: true,
        pluginContributions: registry,
        pluginCatalog: syntheticPluginCatalog([
          syntheticPluginManifest({ id: owner.id, key: 'owner' }),
        ]),
        pluginActivationControl: {
          setEnabledPluginIds: async () => {
            throw new Error('合成插件激活失败');
          },
        },
      },
    );
    try {
      await expect(refreshPluginBackgroundServices(host)).rejects.toThrow();
      expect(seen).toEqual(['started']);
    } finally {
      await waitForAuditCleanup();
      await host.closePluginBackgroundServices();
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });

  it('首次启动不会短暂拉起已停用插件的后台服务', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-disabled-start-'));
    const registry = createPluginContributionRegistry();
    const started: string[] = [];
    const owners = ['enabled', 'disabled'];
    for (const key of owners) {
      registry.register(
        { id: `@fixture/${key}`, version: '0.0.1', generation: 1 },
        'background-service',
        'fixture.runtime',
        backgroundServiceContribution(() => {
          started.push(key);
          return { close: () => undefined };
        }),
      );
    }
    const host = createDesktopHost(
      { home, userId: 'local' },
      {
        deferPluginBackgroundServiceStart: true,
        pluginContributions: registry,
        pluginCatalog: syntheticPluginCatalog(
          owners.map((key) => syntheticPluginManifest({ id: `@fixture/${key}`, key })),
        ),
      },
    );
    try {
      await writeDisabledCapabilities(host.process.docs, new Set(['disabled']));
      await refreshPluginBackgroundServices(host);
      expect(started).toEqual(['enabled']);
    } finally {
      await waitForAuditCleanup();
      await host.closePluginBackgroundServices();
      await host.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
