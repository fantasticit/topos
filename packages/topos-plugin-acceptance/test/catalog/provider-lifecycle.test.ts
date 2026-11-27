import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';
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

const LEGACY_REGISTRY_INTERFACES = new Set(['McpConnectorRegistry', 'ConnectorProviderRegistry']);
const LEGACY_REGISTRY_METHODS = new Set(['addMcpConnector', 'addConnectorProvider']);

function legacyRegistrySyntax(source: string, file: string): readonly string[] {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const matches: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node) && LEGACY_REGISTRY_INTERFACES.has(node.name.text)) {
      matches.push(node.name.text);
    }
    if (ts.isIdentifier(node) && LEGACY_REGISTRY_METHODS.has(node.text)) {
      matches.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return matches;
}

function exportedLegacyRegistryMethods(namespace: Readonly<Record<string, unknown>>): string[] {
  return Object.values(namespace).flatMap((value) => {
    if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
      return [];
    }
    return Reflect.ownKeys(value).flatMap((key) =>
      typeof key === 'string' && LEGACY_REGISTRY_METHODS.has(key) ? [key] : [],
    );
  });
}

async function typescriptFiles(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return typescriptFiles(target);
      }
      return entry.isFile() && /\.tsx?$/u.test(entry.name) ? [target] : [];
    }),
  );
  return nested.flat();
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

async function materializeProviderOwners(
  currentHost: PluginRuntimeHost,
  currentRelations: readonly ProviderRelation[],
  root: string,
): Promise<void> {
  const access = createPluginExtensionSlotAccess(currentHost.registry);
  const relationsBySlot = new Map<string, ProviderRelation[]>();
  for (const relation of currentRelations) {
    const slotRelations = relationsBySlot.get(relation.slot) ?? [];
    slotRelations.push(relation);
    relationsBySlot.set(relation.slot, slotRelations);
  }
  for (const [slot, slotRelations] of relationsBySlot) {
    const owner = slotRelations[0]?.owner;
    if (owner === undefined) {
      throw new Error(`slot ${slot} 没有 owner。`);
    }
    const leases = access.consumers(slot);
    const values = leases.map((lease) => lease.value());
    const packageRoot = path.join(root, owner.packageRoot);
    if (
      values.every((value) => typeof value === 'object' && value !== null && 'commands' in value)
    ) {
      const ownerModule = (await import(
        pathToFileURL(path.join(packageRoot, 'dist/managed-client.js')).href
      )) as {
        connectorRegistryOf(context: { extensionSlots: typeof access }): {
          list(): readonly unknown[];
        };
      };
      expect(ownerModule.connectorRegistryOf({ extensionSlots: access }).list()).toEqual(values);
      continue;
    }
    const ownerModule = (await import(
      pathToFileURL(path.join(packageRoot, 'dist/provider.js')).href
    )) as {
      assertConnectorProvider(value: unknown): void;
      createProviderAdapter(
        value: unknown,
        context: { documents: object; documentNamespace: string },
      ): { readonly definition: { readonly id: string } };
    };
    for (const value of values) {
      ownerModule.assertConnectorProvider(value);
      const adapter = ownerModule.createProviderAdapter(value, {
        documents: {},
        documentNamespace: 'acceptance/provider-lifecycle',
      });
      expect(adapter.definition.id).toBe(
        (value as { readonly definition: { readonly id: string } }).definition.id,
      );
    }
  }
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
    const disabled = host.catalog.filter((entry) => !entry.manifest.capability.defaultEnabled);
    expect(disabled.length).toBeGreaterThan(0);
    expect(disabled.every((entry) => entry.state === 'disabled')).toBe(true);
    await host.revoke();
    const enabledIds = new Set(runtimeCatalog.entries.map((entry) => entry.manifest.id));
    // outcomes 是启动时快照；显式全启用的独立启动同时验证真实激活结果。
    host = await startPluginRuntimeHost({
      bundled: { catalog: runtimeCatalog, root: catalogRoot },
      enabled: (manifest) => enabledIds.has(manifest.id),
    });
  }, 120_000);

  afterAll(async () => {
    await host?.revoke();
    await rm(catalogRoot, { recursive: true, force: true });
  });

  it('每个动态派生 provider 的 package root 都不再公开旧 registry activate', async () => {
    for (const provider of providers) {
      const packageRoot = path.join(catalogRoot, provider.packageRoot);
      const packageDocument = JSON.parse(
        await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
      ) as { readonly main?: unknown; readonly types?: unknown };
      if (typeof packageDocument.main !== 'string' || typeof packageDocument.types !== 'string') {
        throw new Error(`provider ${provider.manifest.id} 没有可验证的 package root export。`);
      }
      const mainFile = path.resolve(packageRoot, packageDocument.main);
      const typesFile = path.resolve(packageRoot, packageDocument.types);
      const namespace = (await import(pathToFileURL(mainFile).href)) as Readonly<
        Record<string, unknown>
      >;
      const [implementation, declarations] = await Promise.all([
        readFile(mainFile, 'utf8'),
        readFile(typesFile, 'utf8'),
      ]);

      expect(Reflect.ownKeys(namespace)).not.toContain('activate');
      expect(exportedLegacyRegistryMethods(namespace)).toEqual([]);
      expect(legacyRegistrySyntax(implementation, mainFile)).toEqual([]);
      expect(legacyRegistrySyntax(declarations, typesFile)).toEqual([]);
    }

    const owners = [...new Map(relations.map(({ owner }) => [owner.manifest.id, owner])).values()];
    for (const owner of owners) {
      const declarationRoot = path.join(catalogRoot, owner.packageRoot, 'dist');
      for (const sourceFile of await typescriptFiles(declarationRoot)) {
        expect(legacyRegistrySyntax(await readFile(sourceFile, 'utf8'), sourceFile)).toEqual([]);
      }
    }
  });

  it('从真实 slot 关系派生十三个 provider，并由 owner 逐一读取真实贡献', async () => {
    // 本次新增钉钉、Telegram、Discord、Slack 四个渠道 provider，均归渠道插件所有。
    expect(providers).toHaveLength(13);
    expect(relations.filter((relation) => relation.required)).toHaveLength(13);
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

    await materializeProviderOwners(host, relations, catalogRoot);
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
      const enabledIds = new Set(runtimeCatalog.entries.map((entry) => entry.manifest.id));
      const isolated = await startPluginRuntimeHost({
        enabled: (manifest) => enabledIds.has(manifest.id),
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
