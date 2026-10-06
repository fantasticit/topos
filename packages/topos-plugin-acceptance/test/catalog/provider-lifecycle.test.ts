import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity } from '@topos/plugin-node-api';
import {
  createPluginExtensionSlotAccess,
  stageWorkspaceBundledPluginCatalog,
  startPluginRuntimeHost,
  type BundledPluginCatalog,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DISTRIBUTION_POLICY = path.join(WORKSPACE_ROOT, 'distribution', 'topos-plugin-bundles.json');

type CatalogEntry = BundledPluginCatalog['entries'][number];

interface ProviderRelation {
  readonly provider: CatalogEntry;
  readonly owner: CatalogEntry;
  readonly slot: string;
  readonly required: boolean;
}

function declaredIds(values: readonly unknown[]): readonly string[] {
  return values.flatMap((value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return [];
    }
    const id = (value as Readonly<Record<string, unknown>>).id;
    return typeof id === 'string' && id.trim() !== '' ? [id] : [];
  });
}

function providerRelations(catalog: BundledPluginCatalog): readonly ProviderRelation[] {
  const ownersBySlot = new Map<string, CatalogEntry>();
  for (const entry of catalog.entries) {
    for (const slot of declaredIds(entry.manifest.declares.providedSlots)) {
      if (slot.endsWith('.connectors')) {
        ownersBySlot.set(slot, entry);
      }
    }
  }
  return catalog.entries.flatMap((provider) =>
    declaredIds(provider.manifest.declares.consumedSlots).flatMap((slot) => {
      const owner = ownersBySlot.get(slot);
      if (owner === undefined) {
        return [];
      }
      const dependency = provider.manifest.capability.dependencies.find(
        (candidate) => candidate.id === owner.manifest.id,
      );
      if (dependency === undefined) {
        throw new Error(`provider ${provider.manifest.id} 没有声明 slot owner 依赖。`);
      }
      return [{ provider, owner, slot, required: dependency.required }];
    }),
  );
}

function providerEntries(relations: readonly ProviderRelation[]): readonly CatalogEntry[] {
  return [...new Map(relations.map(({ provider }) => [provider.manifest.id, provider])).values()];
}

function providerCatalog(
  catalog: BundledPluginCatalog,
  providers: readonly CatalogEntry[],
): BundledPluginCatalog {
  const included = new Set(
    providers.flatMap((provider) => [provider.manifest.id, ...provider.dependencyClosure]),
  );
  return Object.freeze({
    ...catalog,
    entries: Object.freeze(catalog.entries.filter((entry) => included.has(entry.manifest.id))),
  });
}

function identityOf(host: PluginRuntimeHost, pluginId: string): PluginIdentity {
  const identity = host.registry.activePlugins().find((plugin) => plugin.id === pluginId);
  if (identity === undefined) {
    throw new Error(`provider ${pluginId} 没有 active identity。`);
  }
  return identity;
}

function registeredSlots(host: PluginRuntimeHost, pluginId: string): readonly string[] {
  return host.registry
    .list('consumed-slot')
    .filter((record) => record.plugin.id === pluginId)
    .map((record) => record.id)
    .sort();
}

function manifestSlots(manifest: ToposPluginManifest): readonly string[] {
  return [...declaredIds(manifest.declares.consumedSlots)].sort();
}

describe('desktop 发行目录的逐 provider 生命周期', () => {
  let catalogRoot = '';
  let catalog: BundledPluginCatalog;
  let runtimeCatalog: BundledPluginCatalog;
  let relations: readonly ProviderRelation[];
  let providers: readonly CatalogEntry[];
  let host: PluginRuntimeHost;

  beforeAll(async () => {
    catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-provider-acceptance-'));
    catalog = await stageWorkspaceBundledPluginCatalog(
      WORKSPACE_ROOT,
      await readFile(DISTRIBUTION_POLICY, 'utf8'),
      'desktop',
      catalogRoot,
    );
    relations = providerRelations(catalog);
    providers = providerEntries(relations);
    runtimeCatalog = providerCatalog(catalog, providers);
    host = await startPluginRuntimeHost({
      bundled: { catalog: runtimeCatalog, root: catalogRoot },
    });
  }, 120_000);

  afterAll(async () => {
    await host?.revoke();
    await rm(catalogRoot, { recursive: true, force: true });
  });

  it('从真实 slot 关系派生八个 provider，并逐一对账 manifest、activation 与发行权限', () => {
    expect(providers).toHaveLength(8);
    expect(relations.filter((relation) => relation.required)).toHaveLength(8);
    expect(relations.filter((relation) => !relation.required).length).toBeGreaterThan(0);

    for (const provider of providers) {
      const outcome = host.outcomes.find(
        (candidate) => candidate.pluginId === provider.manifest.id,
      );
      const runtimeEntry = host.catalog.find(
        (candidate) => candidate.manifest.id === provider.manifest.id,
      );
      expect(outcome).toMatchObject({ state: 'active' });
      expect(outcome?.missingDeclarations ?? []).toEqual([]);
      expect(runtimeEntry?.state).toBe('active');
      expect(registeredSlots(host, provider.manifest.id)).toEqual(manifestSlots(provider.manifest));
      expect(provider.policy.nativeCapabilities).toEqual([]);
    }

    for (const relation of relations) {
      expect(
        relation.provider.manifest.capability.requires.includes(relation.owner.manifest.id),
      ).toBe(relation.required);
    }
  });

  it('逐个 disable/re-enable 都回收旧注册，且旧 generation 的 slot lease 永久失效', async () => {
    const allIds = new Set(runtimeCatalog.entries.map((entry) => entry.manifest.id));
    for (const provider of providers) {
      const oldIdentity = identityOf(host, provider.manifest.id);
      const unrelated = providers
        .filter((candidate) => candidate.manifest.id !== provider.manifest.id)
        .map((candidate) => identityOf(host, candidate.manifest.id));
      const leases = manifestSlots(provider.manifest).map((slot) => {
        const lease = createPluginExtensionSlotAccess(host.registry)
          .consumers(slot)
          .find((candidate) => candidate.owner.id === provider.manifest.id);
        if (lease === undefined) {
          throw new Error(`provider ${provider.manifest.id} 没有 materialize slot ${slot}。`);
        }
        return lease;
      });

      await host.setEnabledPluginIds(
        new Set([...allIds].filter((pluginId) => pluginId !== provider.manifest.id)),
      );

      expect(host.registry.generationState(oldIdentity)).toBe('disabled');
      expect(registeredSlots(host, provider.manifest.id)).toEqual([]);
      for (const lease of leases) {
        expect(() => lease.value()).toThrow(expect.objectContaining({ code: 'SCOPE_EXPIRED' }));
      }
      for (const identity of unrelated) {
        expect(identityOf(host, identity.id)).toEqual(identity);
      }

      await host.setEnabledPluginIds(allIds);

      const current = identityOf(host, provider.manifest.id);
      expect(current.generation).toBeGreaterThan(oldIdentity.generation);
      expect(registeredSlots(host, provider.manifest.id)).toEqual(manifestSlots(provider.manifest));
      for (const lease of leases) {
        expect(() => lease.value()).toThrow(expect.objectContaining({ code: 'SCOPE_EXPIRED' }));
        lease.release();
      }
    }
  }, 120_000);

  it('逐个 provider 加载失败只标记自身，不阻断无依赖 provider', async () => {
    for (const provider of providers) {
      const target = path.resolve(
        catalogRoot,
        provider.packageRoot,
        provider.manifest.runtime.entry,
      );
      const isolated = await startPluginRuntimeHost({
        bundled: {
          catalog: runtimeCatalog,
          root: catalogRoot,
          importModule: async (entryPath) => {
            if (path.resolve(entryPath) === target) {
              throw new Error(`拒绝加载 ${provider.manifest.id}`);
            }
            return import(pathToFileURL(entryPath).href);
          },
        },
      });
      try {
        expect(
          isolated.outcomes.find((outcome) => outcome.pluginId === provider.manifest.id),
        ).toMatchObject({ state: 'failed', code: 'PLUGIN_LOAD_FAILED' });
        const unrelatedProviders = providers.filter(
          (candidate) =>
            candidate.manifest.id !== provider.manifest.id &&
            !candidate.dependencyClosure.includes(provider.manifest.id),
        );
        expect(unrelatedProviders.length).toBeGreaterThan(0);
        for (const unrelated of unrelatedProviders) {
          expect(
            isolated.outcomes.find((outcome) => outcome.pluginId === unrelated.manifest.id),
          ).toMatchObject({ state: 'active' });
          expect(registeredSlots(isolated, unrelated.manifest.id)).toEqual(
            manifestSlots(unrelated.manifest),
          );
        }
      } finally {
        await isolated.revoke();
      }
    }
  }, 120_000);
});
