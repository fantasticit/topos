import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { backgroundServiceContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry, pluginPackageDigest } from '@topos/plugin-runtime';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { refreshPluginBackgroundServices } from '@/plugin-enablement-rpc.js';
import { createDesktopHost, startDaemon } from '@/main.js';

import { syntheticPluginCatalog, syntheticPluginManifest } from '@/../test/synthetic-plugin.js';
import { waitForAuditCleanup } from '@/../test/setup-audit-cleanup.js';

describe('后台激活的插件提供方', () => {
  it('真实后台启动在提供方全部激活后才启动服务', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-deferred-daemon-'));
    const catalogRoot = await mkdtemp(path.join(os.tmpdir(), 'topos-deferred-catalog-'));
    try {
      const owner = syntheticPluginManifest({
        id: '@fixture/owner',
        key: 'owner',
        backgroundServices: [{ id: 'fixture.runtime' }],
      });
      const provider = syntheticPluginManifest({
        id: '@fixture/provider',
        key: 'provider',
        requires: [owner.id],
      });
      const manifests = [
        {
          manifest: {
            ...owner,
            declares: {
              ...owner.declares,
              providedSlots: [{ id: 'fixture.providers' }],
            },
          },
          source: `import { writeFileSync } from 'node:fs';
import path from 'node:path';
export function activate(registrar) {
  registrar.register('provided-slot', 'fixture.providers', { cardinality: 'many', scope: 'process' });
  registrar.register('background-service', 'fixture.runtime', {
    start(context) {
      const seen = context.extensionSlots.consumers('fixture.providers').map((lease) => lease.value());
      writeFileSync(path.join(context.home, 'providers.json'), JSON.stringify(seen));
      return { close() {} };
    },
  });
}`,
        },
        {
          manifest: {
            ...provider,
            declares: {
              ...provider.declares,
              consumedSlots: [{ id: 'fixture.providers' }],
            },
          },
          source: `export function activate(registrar) {
  registrar.register('consumed-slot', 'fixture.providers', { kind: 'available' });
}`,
        },
      ];
      const entries = [];
      for (const [index, fixture] of manifests.entries()) {
        const packageRoot = path.join('packages', String(index));
        const root = path.join(catalogRoot, packageRoot);
        await mkdir(path.join(root, 'dist'), { recursive: true });
        await writeFile(path.join(root, 'dist', 'plugin.js'), fixture.source);
        entries.push({
          manifest: fixture.manifest,
          packageRoot,
          digest: await pluginPackageDigest(root),
          pluginKey: `p_${Buffer.from(fixture.manifest.id).toString('base64url')}`,
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: index === 0 ? [] : [owner.id],
        });
      }
      await writeFile(
        path.join(catalogRoot, 'plugin-catalog.json'),
        JSON.stringify({ version: 1, profile: 'fixture', entries }),
      );
      const daemon = await startDaemon({
        target: { home, userId: 'local' },
        argv: [],
        stderr: { write: () => true },
        pluginCatalogRoot: catalogRoot,
        deferPluginActivation: true,
      });
      try {
        await vi.waitFor(async () => {
          expect(JSON.parse(await readFile(path.join(home, 'providers.json'), 'utf8'))).toEqual([
            { kind: 'available' },
          ]);
        });
      } finally {
        await daemon.stop();
      }
    } finally {
      await rm(catalogRoot, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  });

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
