import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { PluginManifestError, parseToposPluginManifest } from '@topos/plugin-contract';

import type { PluginCandidate } from './candidate-pipeline.js';
import { captureCompatCapsule } from './compat-capsule.js';
import {
  expertPackageMigrationModuleOf,
  importPluginModule,
  pluginMigrationModuleOf,
  pluginModuleOf,
} from './module-loader.js';

export type PluginDiscoveryErrorCode =
  | 'PLUGIN_MANIFEST_INVALID'
  | 'PLUGIN_DIGEST_FAILED'
  | 'PLUGIN_ENTRY_INVALID'
  | 'PLUGIN_SOURCE_CHANGED_DURING_STAGE'
  | 'PLUGIN_STAGE_UNSAFE_ENTRY'
  | 'PLUGIN_OBJECT_PUBLISH_CONFLICT';

export interface RejectedPluginCandidate {
  readonly directory: string;
  readonly packageRoot: string;
  readonly code: PluginDiscoveryErrorCode;
  readonly reason: string;
}

export interface InstalledPluginDiscovery {
  readonly candidates: readonly ObservedInstalledPlugin[];
  readonly rejected: readonly RejectedPluginCandidate[];
}

export type ObservedInstalledPlugin = Pick<
  PluginCandidate,
  'manifest' | 'source' | 'packageRoot' | 'digest' | 'nativeCapabilities' | 'compatArtifact'
>;

export interface ExecutableInstalledPluginDiscovery {
  readonly candidates: readonly PluginCandidate[];
  readonly rejected: readonly RejectedPluginCandidate[];
}

export interface InstalledPluginDiscoveryOptions {
  readonly importModule?: ((entryPath: string) => Promise<unknown>) | undefined;
}

class DigestError extends Error {}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

interface PluginPackageDigestOptions {
  readonly ignoredRootDirectories?: readonly string[];
}

async function fileDigests(
  root: string,
  current: string,
  options: PluginPackageDigestOptions,
): Promise<readonly string[]> {
  const lines: string[] = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (
      current === root &&
      entry.isDirectory() &&
      options.ignoredRootDirectories?.includes(entry.name) === true
    ) {
      continue;
    }
    if (entry.isSymbolicLink()) {
      throw new DigestError(`插件目录含符号链接：${full}。`);
    }
    if (entry.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 摘要必须覆盖确定的完整目录树。
      lines.push(...(await fileDigests(root, full, options)));
    } else if (entry.isFile()) {
      // eslint-disable-next-line no-await-in-loop -- 与路径、可执行语义一起按确定顺序进入摘要。
      const [bytes, info] = await Promise.all([readFile(full), lstat(full)]);
      const relative = path.relative(root, full).split(path.sep).join('/');
      lines.push(`${relative}\0${info.mode & 0o111}\0${sha256(bytes)}`);
    }
  }
  return lines;
}

export async function pluginPackageDigest(
  root: string,
  options: PluginPackageDigestOptions = {},
): Promise<string> {
  const lines = await fileDigests(root, root, options);
  return `sha256:${sha256([...lines].sort().join('\n'))}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): PluginDiscoveryErrorCode {
  if (error instanceof DigestError) {
    return 'PLUGIN_DIGEST_FAILED';
  }
  return error instanceof PluginManifestError ? 'PLUGIN_MANIFEST_INVALID' : 'PLUGIN_ENTRY_INVALID';
}

async function readCandidate(
  packageRoot: string,
  directory: string,
  runtimeId: string,
  exposeCompatLoader: boolean,
  importModule: (entryPath: string) => Promise<unknown>,
): Promise<PluginCandidate | RejectedPluginCandidate | undefined> {
  try {
    if ((await readdir(packageRoot)).length === 0) {
      return undefined;
    }
    const manifest = parseToposPluginManifest(
      await readFile(path.join(packageRoot, 'package.json'), 'utf8'),
    );
    const installedManifest = Object.freeze({
      ...manifest,
      capability: Object.freeze({ ...manifest.capability, defaultEnabled: false }),
    });
    const entryPath = path.join(packageRoot, installedManifest.runtime.entry);
    const migrationPath =
      installedManifest.migration === undefined
        ? undefined
        : path.join(packageRoot, installedManifest.migration.entry);
    const digest = await pluginPackageDigest(packageRoot);
    const compatCapsule =
      installedManifest.compat === undefined
        ? undefined
        : await captureCompatCapsule(
            packageRoot,
            installedManifest.compat.entry,
            installedManifest.compat.version,
            { ownerId: installedManifest.id, runtimeId },
            importModule,
          );
    return Object.freeze({
      manifest: installedManifest,
      source: 'installed' as const,
      packageRoot,
      digest,
      nativeCapabilities: Object.freeze([]),
      ...(compatCapsule === undefined
        ? {}
        : {
            compatArtifact: compatCapsule.identity,
            ...(exposeCompatLoader ? { loadCompat: compatCapsule.load } : {}),
          }),
      async load() {
        return pluginModuleOf(await importModule(entryPath));
      },
      async loadExpertPackageMigration(entry: string) {
        return expertPackageMigrationModuleOf(await importModule(path.join(packageRoot, entry)));
      },
      ...(migrationPath === undefined
        ? {}
        : {
            async loadMigration() {
              return pluginMigrationModuleOf(await importModule(migrationPath));
            },
          }),
    });
  } catch (error) {
    return Object.freeze({
      directory,
      packageRoot,
      code: codeOf(error),
      reason: messageOf(error),
    });
  }
}

function isCandidate(
  value: PluginCandidate | RejectedPluginCandidate | undefined,
): value is PluginCandidate {
  return value !== undefined && 'manifest' in value;
}

function safeDirectory(name: string): boolean {
  return (
    name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\\')
  );
}

async function discoverInstalledPluginsInternal(
  parent: string,
  exposeCompatLoader: boolean,
  options: InstalledPluginDiscoveryOptions = {},
): Promise<ExecutableInstalledPluginDiscovery> {
  let entries;
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch {
    return Object.freeze({ candidates: Object.freeze([]), rejected: Object.freeze([]) });
  }
  const directories = entries
    .filter((entry) => entry.isDirectory() && safeDirectory(entry.name))
    .map((entry) => entry.name)
    .sort();
  const importModule = options.importModule ?? importPluginModule;
  const runtimeId = randomUUID();
  const discovered = await Promise.all(
    directories.map(async (directory) =>
      readCandidate(
        path.join(parent, directory),
        directory,
        runtimeId,
        exposeCompatLoader,
        importModule,
      ),
    ),
  );
  return Object.freeze({
    candidates: Object.freeze(discovered.filter(isCandidate)),
    rejected: Object.freeze(
      discovered.filter(
        (one): one is RejectedPluginCandidate => one !== undefined && !isCandidate(one),
      ),
    ),
  });
}

interface InstalledPackageRoot {
  readonly directory: string;
  readonly packageRoot: string;
}

async function discoverInstalledPackageRootsInternal(
  packages: readonly InstalledPackageRoot[],
  exposeCompatLoader: boolean,
  options: InstalledPluginDiscoveryOptions = {},
): Promise<ExecutableInstalledPluginDiscovery> {
  const importModule = options.importModule ?? importPluginModule;
  const runtimeId = randomUUID();
  const discovered = await Promise.all(
    [...packages]
      .sort((left, right) => left.directory.localeCompare(right.directory))
      .map(({ directory, packageRoot }) =>
        readCandidate(packageRoot, directory, runtimeId, exposeCompatLoader, importModule),
      ),
  );
  return Object.freeze({
    candidates: Object.freeze(discovered.filter(isCandidate)),
    rejected: Object.freeze(
      discovered.filter(
        (one): one is RejectedPluginCandidate => one !== undefined && !isCandidate(one),
      ),
    ),
  });
}

export async function discoverInstalledPlugins(
  parent: string,
  options: InstalledPluginDiscoveryOptions = {},
): Promise<InstalledPluginDiscovery> {
  const discovery = await discoverInstalledPluginsInternal(parent, false, options);
  return Object.freeze({
    candidates: Object.freeze(
      discovery.candidates.map((candidate) =>
        Object.freeze({
          manifest: candidate.manifest,
          source: candidate.source,
          packageRoot: candidate.packageRoot,
          digest: candidate.digest,
          nativeCapabilities: candidate.nativeCapabilities,
          compatArtifact: candidate.compatArtifact,
        }),
      ),
    ),
    rejected: discovery.rejected,
  });
}

/** Filesystem host 的 staged roots 私有入口；不从包入口导出。 */
export function discoverStagedInstalledPlugins(
  packages: readonly InstalledPackageRoot[],
  exposeCompatLoader: boolean,
  options: InstalledPluginDiscoveryOptions = {},
): Promise<ExecutableInstalledPluginDiscovery> {
  return discoverInstalledPackageRootsInternal(packages, exposeCompatLoader, options);
}
