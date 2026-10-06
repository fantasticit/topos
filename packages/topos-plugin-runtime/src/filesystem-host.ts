import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { EventStore } from '@topos/core';
import {
  parseSignedLegacyOwnershipProof,
  type SignedLegacyOwnershipProof,
} from '@topos/plugin-contract';

import { parseBundledPluginCatalog } from './bundled-catalog.js';
import { VERIFIED_LEGACY_COMPAT_AUTHORITY } from './compat-authority.js';
import { bootstrapPlatformLegacyOwnershipAuthority } from './legacy-ownership-authority.js';
import { reconcileLegacyOwnershipManifest } from './legacy-compat-reconciliation.js';
import {
  assertLegacyOwnershipRegistry,
  type LegacyOwnershipProofImported,
  type LegacyOwnershipRegistry,
} from './legacy-ownership-registry.js';
import {
  startPluginRuntimeHostWithInstalledDiscovery,
  type PluginRuntimeHost,
  type PluginRuntimeHostOptions,
} from './host-runtime.js';
import { discoverStagedInstalledPlugins } from './installed-discovery.js';
import { stageInstalledPackages } from './installed-staging.js';

export interface FilesystemPluginRuntimeHostOptions extends Omit<
  PluginRuntimeHostOptions,
  'bundled' | 'installedRoot' | typeof VERIFIED_LEGACY_COMPAT_AUTHORITY
> {
  readonly bundledRoot?: string;
  readonly installedRoot?: string;
  readonly installedObjectRoot?: string;
  readonly legacyOwnership?:
    | {
        readonly registry: LegacyOwnershipRegistry;
        readonly store?: never;
      }
    | {
        readonly registry?: never;
        readonly store: EventStore<LegacyOwnershipProofImported>;
      };
}

async function optionalFile(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

async function releaseProofOf(
  bundledRoot: string | undefined,
): Promise<SignedLegacyOwnershipProof | undefined> {
  if (bundledRoot === undefined) {
    return undefined;
  }
  const compatRoot = path.join(bundledRoot, 'compat');
  const [payload, signatureBytes] = await Promise.all([
    optionalFile(path.join(compatRoot, 'legacy-ownership-catalog.json')),
    optionalFile(path.join(compatRoot, 'legacy-ownership-catalog.sig.json')),
  ]);
  if (payload === undefined && signatureBytes === undefined) {
    return undefined;
  }
  if (payload === undefined || signatureBytes === undefined) {
    throw new Error('历史所有权 catalog 与 detached signature 必须同时存在。');
  }
  const signature = JSON.parse(signatureBytes.toString('utf8')) as unknown;
  if (typeof signature !== 'object' || signature === null || Array.isArray(signature)) {
    throw new Error('历史所有权签名文件必须是对象。');
  }
  return parseSignedLegacyOwnershipProof({
    ...(signature as Record<string, unknown>),
    payloadBase64url: payload.toString('base64url'),
  });
}

function ownershipBlocksOf(
  catalog: readonly import('./host-runtime.js').PluginRuntimeCatalogEntry[],
  ownership: import('./legacy-ownership-registry.js').LegacyOwnershipSnapshot | undefined,
) {
  if (ownership === undefined) {
    return [];
  }
  return catalog.flatMap((entry) => {
    const result = reconcileLegacyOwnershipManifest(
      entry.manifest,
      entry.compatArtifact,
      ownership,
    );
    return result.compatible
      ? []
      : [
          {
            pluginId: entry.manifest.id,
            state: 'incompatible' as const,
            code: result.code,
            reason: `插件的历史兼容声明未通过所有权对账：${result.kind}:${result.id}。`,
          },
        ];
  });
}

export async function startFilesystemPluginRuntimeHost(
  options: FilesystemPluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  let registry: LegacyOwnershipRegistry | undefined;
  let releaseAlreadyImported = false;
  if (options.legacyOwnership !== undefined && 'store' in options.legacyOwnership) {
    if (options.bundledRoot === undefined) {
      throw new Error('平台历史所有权 store 需要 bundledRoot 提供发行信任资产。');
    }
    const authority = await bootstrapPlatformLegacyOwnershipAuthority({
      compatRoot: path.join(options.bundledRoot, 'compat'),
      store: options.legacyOwnership.store,
    });
    registry = authority?.registry;
    releaseAlreadyImported = authority !== undefined;
  } else if (options.legacyOwnership !== undefined) {
    assertLegacyOwnershipRegistry(options.legacyOwnership.registry);
    registry = options.legacyOwnership.registry;
  }
  let ownership = registry === undefined ? undefined : await registry.snapshot();
  const bootstrapOwnership = async (): Promise<void> => {
    if (registry === undefined || releaseAlreadyImported) {
      return;
    }
    const releaseProof = await releaseProofOf(options.bundledRoot);
    if (releaseProof !== undefined) {
      ownership = await registry.import(releaseProof);
    }
  };
  const bundled =
    options.bundledRoot === undefined
      ? undefined
      : {
          root: options.bundledRoot,
          catalog: parseBundledPluginCatalog(
            await readFile(path.join(options.bundledRoot, 'plugin-catalog.json'), 'utf8'),
          ),
        };
  let beforeActivation: PluginRuntimeHostOptions['beforeActivation'];
  if (options.beforeActivation !== undefined) {
    const configuredBeforeActivation = options.beforeActivation;
    beforeActivation = async (catalog) => [
      ...ownershipBlocksOf(catalog, ownership),
      ...(await configuredBeforeActivation(catalog)),
    ];
  } else if (ownership !== undefined) {
    beforeActivation = async (catalog) => ownershipBlocksOf(catalog, ownership);
  }
  const discoverInstalled = async () => {
    if (options.installedRoot === undefined) {
      return Object.freeze({ candidates: Object.freeze([]), rejected: Object.freeze([]) });
    }
    const staged = await stageInstalledPackages(
      options.installedRoot,
      options.installedObjectRoot ?? `${options.installedRoot}.objects`,
    );
    const discovered = await discoverStagedInstalledPlugins(staged.staged, {
      importModule: options.installedImportModule,
    });
    return Object.freeze({
      candidates: discovered.candidates,
      rejected: Object.freeze([...staged.rejected, ...discovered.rejected]),
    });
  };
  return startPluginRuntimeHostWithInstalledDiscovery(
    {
      ...(bundled === undefined ? {} : { bundled }),
      ...(options.installedImportModule === undefined
        ? {}
        : { installedImportModule: options.installedImportModule }),
      ...(options.allowInstalledOverride === undefined
        ? {}
        : { allowInstalledOverride: options.allowInstalledOverride }),
      ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
      ...(registry === undefined ? {} : { [VERIFIED_LEGACY_COMPAT_AUTHORITY]: true as const }),
      beforeInstalledDiscovery: async () => {
        await bootstrapOwnership();
        await options.beforeInstalledDiscovery?.();
      },
      ...(beforeActivation === undefined ? {} : { beforeActivation }),
    },
    discoverInstalled,
  );
}
