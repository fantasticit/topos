import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { ToposPluginModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog, BundledPluginCatalogEntry } from './bundled-catalog.js';
import type { BundledExecutablePluginCandidate } from './candidate-pipeline.js';
import { captureCompatCapsule } from './compat-capsule.js';
import { pluginPackageDigest } from './installed-discovery.js';
import {
  expertPackageMigrationModuleOf,
  importPluginModule,
  pluginMigrationModuleOf,
  pluginModuleOf,
} from './module-loader.js';

export type BundledPluginLoadErrorCode =
  | 'PLUGIN_CATALOG_ROOT_VIOLATION'
  | 'PLUGIN_DEPENDENCY_ROOT_VIOLATION'
  | 'PLUGIN_DEPENDENCY_DIGEST_MISMATCH'
  | 'PLUGIN_DEPENDENCY_DIGEST_FAILED'
  | 'PLUGIN_DIGEST_MISMATCH'
  | 'PLUGIN_DIGEST_FAILED'
  | 'PLUGIN_ENTRY_INVALID';

export interface RejectedBundledPlugin {
  readonly pluginId: string;
  readonly packageRoot: string;
  readonly code: BundledPluginLoadErrorCode;
  readonly reason: string;
}

export interface BundledPluginLoadResult {
  readonly candidates: readonly BundledExecutablePluginCandidate[];
  readonly rejected: readonly RejectedBundledPlugin[];
}

export interface BundledPluginLoadOptions {
  readonly importModule?: ((entryPath: string) => Promise<unknown>) | undefined;
}

function within(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function rejected(
  entry: BundledPluginCatalogEntry,
  code: BundledPluginLoadErrorCode,
  reason: string,
): RejectedBundledPlugin {
  return Object.freeze({
    pluginId: entry.manifest.id,
    packageRoot: entry.packageRoot,
    code,
    reason,
  });
}

async function candidateOf(
  entry: BundledPluginCatalogEntry,
  catalogRoot: string,
  runtimeId: string,
  exposeCompatLoader: boolean,
  importModule: (entryPath: string) => Promise<unknown>,
): Promise<BundledExecutablePluginCandidate | RejectedBundledPlugin> {
  const packageRoot = path.resolve(catalogRoot, entry.packageRoot);
  if (!within(catalogRoot, packageRoot)) {
    return rejected(entry, 'PLUGIN_CATALOG_ROOT_VIOLATION', '插件包不在发行目录根内。');
  }
  const entryPath = path.resolve(packageRoot, entry.manifest.runtime.entry);
  if (!within(packageRoot, entryPath)) {
    return rejected(entry, 'PLUGIN_ENTRY_INVALID', '插件入口不在插件包根内。');
  }
  let actualDigest: string;
  try {
    actualDigest = await pluginPackageDigest(packageRoot);
  } catch (error) {
    return rejected(entry, 'PLUGIN_DIGEST_FAILED', messageOf(error));
  }
  if (actualDigest !== entry.digest) {
    return rejected(entry, 'PLUGIN_DIGEST_MISMATCH', '插件包内容摘要与发行目录不一致。');
  }
  let compatCapsule;
  try {
    compatCapsule =
      entry.manifest.compat === undefined
        ? undefined
        : await captureCompatCapsule(
            packageRoot,
            entry.manifest.compat.entry,
            entry.manifest.compat.version,
            { ownerId: entry.manifest.id, runtimeId },
            importModule,
          );
  } catch (error) {
    return rejected(entry, 'PLUGIN_ENTRY_INVALID', messageOf(error));
  }
  const migrationPath =
    entry.manifest.migration === undefined
      ? undefined
      : path.resolve(packageRoot, entry.manifest.migration.entry);
  return Object.freeze({
    manifest: entry.manifest,
    source: 'bundled' as const,
    packageRoot,
    digest: entry.digest,
    nativeCapabilities: entry.policy.nativeCapabilities,
    ...(entry.policy.nativeCapabilityPolicies === undefined
      ? {}
      : { nativeCapabilityPolicies: entry.policy.nativeCapabilityPolicies }),
    ...(compatCapsule === undefined
      ? {}
      : {
          compatArtifact: compatCapsule.identity,
          ...(exposeCompatLoader ? { loadCompat: compatCapsule.load } : {}),
        }),
    async load(): Promise<ToposPluginModule> {
      return pluginModuleOf(await importModule(entryPath));
    },
    async loadExpertPackageMigration(entry: string) {
      const compatibilityPath = path.resolve(packageRoot, entry);
      if (!within(packageRoot, compatibilityPath)) {
        throw new TypeError('专家包兼容入口不在插件包根内。');
      }
      return expertPackageMigrationModuleOf(await importModule(compatibilityPath));
    },
    ...(migrationPath === undefined
      ? {}
      : {
          async loadMigration() {
            return pluginMigrationModuleOf(await importModule(migrationPath));
          },
        }),
  });
}

function isCandidate(
  value: BundledExecutablePluginCandidate | RejectedBundledPlugin,
): value is BundledExecutablePluginCandidate {
  return 'manifest' in value;
}

async function runtimeDependencyFailure(
  catalog: BundledPluginCatalog,
  catalogRoot: string,
): Promise<
  Readonly<{ readonly code: BundledPluginLoadErrorCode; readonly reason: string }> | undefined
> {
  if (catalog.runtimeDependencies === undefined) {
    return undefined;
  }
  const dependencyRoot = path.resolve(catalogRoot, catalog.runtimeDependencies.root);
  if (!within(catalogRoot, dependencyRoot)) {
    return Object.freeze({
      code: 'PLUGIN_DEPENDENCY_ROOT_VIOLATION',
      reason: '插件生产依赖不在发行目录根内。',
    });
  }
  let digest: string;
  try {
    digest = await pluginPackageDigest(dependencyRoot);
  } catch (error) {
    return Object.freeze({
      code: 'PLUGIN_DEPENDENCY_DIGEST_FAILED',
      reason: messageOf(error),
    });
  }
  return digest === catalog.runtimeDependencies.digest
    ? undefined
    : Object.freeze({
        code: 'PLUGIN_DEPENDENCY_DIGEST_MISMATCH',
        reason: '插件生产依赖内容摘要与发行目录不一致。',
      });
}

async function loadBundledPluginCandidatesInternal(
  catalog: BundledPluginCatalog,
  catalogRoot: string,
  exposeCompatLoader: boolean,
  options: BundledPluginLoadOptions = {},
): Promise<BundledPluginLoadResult> {
  const dependencyFailure = await runtimeDependencyFailure(catalog, catalogRoot);
  if (dependencyFailure !== undefined) {
    return Object.freeze({
      candidates: Object.freeze([]),
      rejected: Object.freeze(
        catalog.entries.map((entry) =>
          rejected(entry, dependencyFailure.code, dependencyFailure.reason),
        ),
      ),
    });
  }
  const importModule = options.importModule ?? importPluginModule;
  const runtimeId = randomUUID();
  const loaded = await Promise.all(
    catalog.entries.map(async (entry) =>
      candidateOf(entry, catalogRoot, runtimeId, exposeCompatLoader, importModule),
    ),
  );
  return Object.freeze({
    candidates: Object.freeze(loaded.filter(isCandidate)),
    rejected: Object.freeze(
      loaded.filter((one): one is RejectedBundledPlugin => !isCandidate(one)),
    ),
  });
}

export async function loadBundledPluginCandidates(
  catalog: BundledPluginCatalog,
  catalogRoot: string,
  options: BundledPluginLoadOptions = {},
): Promise<BundledPluginLoadResult> {
  return loadBundledPluginCandidatesInternal(catalog, catalogRoot, false, options);
}

/** 仅 Host 在已建立 legacy ownership authority 后使用；不从包入口导出。 */
export async function loadBundledPluginCandidatesWithCompatAuthority(
  catalog: BundledPluginCatalog,
  catalogRoot: string,
  options: BundledPluginLoadOptions = {},
): Promise<BundledPluginLoadResult> {
  return loadBundledPluginCandidatesInternal(catalog, catalogRoot, true, options);
}
