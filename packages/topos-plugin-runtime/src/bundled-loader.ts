import path from 'node:path';

import type { ToposPluginModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog, BundledPluginCatalogEntry } from './bundled-catalog.js';
import {
  duplicateCapabilityIdentities,
  pluginModelSlotIssueOf,
} from './capability-declarations.js';
import {
  bundledDependencyRootPresent,
  bundledPackageStructureIssue,
  type BundledContentVerification,
} from './bundled-structure.js';
import type { BundledExecutablePluginCandidate } from './candidate-pipeline.js';
import { pluginPackageDigest } from './package-digest.js';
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
  | 'PLUGIN_ENTRY_INVALID'
  | 'PLUGIN_MANIFEST_INVALID'
  | 'PLUGIN_PACKAGE_LAYOUT_INVALID';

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
  /**
   * 缺省 `'full'`：逐文件摘要与目录记录比对。`'structural'` 只给与宿主代码同处一个安装目录的
   * 随发行物目录（判据在组合根），见 `openspec/changes/topos-bundled-catalog-trust`。
   */
  readonly contentVerification?: BundledContentVerification | undefined;
  /** 内容摘要的实现；注入只为用例计数。 */
  readonly packageDigest?: ((root: string) => Promise<string>) | undefined;
}

interface ContentCheck {
  readonly verification: BundledContentVerification;
  readonly packageDigest: (root: string) => Promise<string>;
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

/** 包内容核对：全量比摘要，结构模式只看目录名与入口；通过返回 `undefined`。 */
async function contentRejection(
  entry: BundledPluginCatalogEntry,
  catalogRoot: string,
  packageRoot: string,
  check: ContentCheck,
): Promise<RejectedBundledPlugin | undefined> {
  if (check.verification === 'structural') {
    const issue = await bundledPackageStructureIssue(entry, catalogRoot);
    return issue === undefined ? undefined : rejected(entry, issue.code, issue.reason);
  }
  let actualDigest: string;
  try {
    actualDigest = await check.packageDigest(packageRoot);
  } catch (error) {
    return rejected(entry, 'PLUGIN_DIGEST_FAILED', messageOf(error));
  }
  return actualDigest === entry.digest
    ? undefined
    : rejected(entry, 'PLUGIN_DIGEST_MISMATCH', '插件包内容摘要与发行目录不一致。');
}

async function candidateOf(
  entry: BundledPluginCatalogEntry,
  catalogRoot: string,
  importModule: (entryPath: string) => Promise<unknown>,
  check: ContentCheck,
): Promise<BundledExecutablePluginCandidate | RejectedBundledPlugin> {
  const packageRoot = path.resolve(catalogRoot, entry.packageRoot);
  if (!within(catalogRoot, packageRoot)) {
    return rejected(entry, 'PLUGIN_CATALOG_ROOT_VIOLATION', '插件包不在发行目录根内。');
  }
  const entryPath = path.resolve(packageRoot, entry.manifest.runtime.entry);
  if (!within(packageRoot, entryPath)) {
    return rejected(entry, 'PLUGIN_ENTRY_INVALID', '插件入口不在插件包根内。');
  }
  const contentFailure = await contentRejection(entry, catalogRoot, packageRoot, check);
  if (contentFailure !== undefined) {
    return contentFailure;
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
  check: ContentCheck,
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
  if (check.verification === 'structural') {
    return (await bundledDependencyRootPresent(dependencyRoot))
      ? undefined
      : Object.freeze({
          code: 'PLUGIN_DEPENDENCY_ROOT_VIOLATION',
          reason: '插件生产依赖目录不存在或不是普通目录。',
        });
  }
  let digest: string;
  try {
    digest = await check.packageDigest(dependencyRoot);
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

export async function loadBundledPluginCandidates(
  catalog: BundledPluginCatalog,
  catalogRoot: string,
  options: BundledPluginLoadOptions = {},
): Promise<BundledPluginLoadResult> {
  const check: ContentCheck = Object.freeze({
    verification: options.contentVerification ?? 'full',
    packageDigest: options.packageDigest ?? ((root: string) => pluginPackageDigest(root)),
  });
  const dependencyFailure = await runtimeDependencyFailure(catalog, catalogRoot, check);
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
  const duplicates = duplicateCapabilityIdentities(catalog.entries.map((entry) => entry.manifest));
  const loaded = await Promise.all(
    catalog.entries.map(async (entry) => {
      const issue = duplicates.get(entry.manifest.id) ?? pluginModelSlotIssueOf(entry.manifest);
      return issue === undefined
        ? candidateOf(entry, catalogRoot, importModule, check)
        : rejected(entry, 'PLUGIN_MANIFEST_INVALID', issue);
    }),
  );
  return Object.freeze({
    candidates: Object.freeze(loaded.filter(isCandidate)),
    rejected: Object.freeze(
      loaded.filter((one): one is RejectedBundledPlugin => !isCandidate(one)),
    ),
  });
}
