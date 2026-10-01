import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type { ToposPluginMigrationModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog } from './bundled-catalog.js';
import { loadBundledPluginCandidates } from './bundled-loader.js';
import {
  activateCandidates,
  type PluginActivationOutcome,
  type PluginCandidate,
  type PluginCandidateSource,
} from './candidate-pipeline.js';
import {
  createPluginContributionRegistry,
  type PluginContributionRegistry,
} from './contribution-registry.js';
import { discoverInstalledPlugins } from './installed-discovery.js';

export interface PluginRuntimeDiagnostic {
  readonly source: PluginCandidateSource;
  readonly code: string;
  readonly reason: string;
  readonly pluginId?: string;
  readonly packageRoot: string;
}

export interface PluginRuntimeHostOptions {
  readonly bundled?: {
    readonly catalog: BundledPluginCatalog;
    readonly root: string;
  };
  readonly installedRoot?: string;
  readonly allowInstalledOverride?: boolean;
  readonly enabled?: (manifest: ToposPluginManifest, source: PluginCandidateSource) => boolean;
  /** 发现与摘要校验之后、执行任何行为入口之前的通用迁移/策略门闩。 */
  readonly beforeActivation?: (
    catalog: readonly PluginRuntimeCatalogEntry[],
  ) => Promise<readonly PluginPreActivationBlock[]>;
}

export interface PluginPreActivationBlock {
  readonly pluginId: string;
  readonly state: Extract<PluginState, 'migration-pending' | 'failed' | 'incompatible'>;
  readonly code: string;
  readonly reason: string;
}

export interface PluginRuntimeHost {
  readonly registry: PluginContributionRegistry;
  /** 已通过发现与摘要校验的权威目录；禁用项仍保留，供 management surface 使用。 */
  readonly catalog: readonly PluginRuntimeCatalogEntry[];
  readonly outcomes: readonly PluginActivationOutcome[];
  readonly diagnostics: readonly PluginRuntimeDiagnostic[];
  readonly disabledPluginIds: readonly string[];
  revoke(): Promise<void>;
}

export interface PluginRuntimeCatalogEntry {
  readonly manifest: ToposPluginManifest;
  readonly source: PluginCandidateSource;
  readonly packageRoot: string;
  readonly digest: string;
  readonly state: PluginState;
  readonly code?: string;
  readonly reason?: string;
  /** 迁移入口与行为启用状态无关；调用方仍须先完成授信与来源所有权校验。 */
  readonly loadMigration?: (() => Promise<ToposPluginMigrationModule>) | undefined;
}

function catalogOf(
  candidates: readonly PluginCandidate[],
  active: readonly PluginCandidate[],
  outcomes: readonly PluginActivationOutcome[],
  blocked: ReadonlyMap<string, PluginPreActivationBlock> = new Map(),
): readonly PluginRuntimeCatalogEntry[] {
  const outcomesById = new Map(outcomes.map((outcome) => [outcome.pluginId, outcome]));
  const activeIds = new Set(active.map((candidate) => candidate.manifest.id));
  return Object.freeze(
    candidates
      .map((candidate) => {
        const outcome = outcomesById.get(candidate.manifest.id);
        const block = blocked.get(candidate.manifest.id);
        const code = block?.code ?? outcome?.code;
        const reason = block?.reason ?? outcome?.reason;
        return Object.freeze({
          manifest: candidate.manifest,
          source: candidate.source,
          packageRoot: candidate.packageRoot,
          digest: candidate.digest,
          state:
            block?.state ??
            (activeIds.has(candidate.manifest.id) ? (outcome?.state ?? 'failed') : 'disabled'),
          ...(candidate.loadMigration === undefined
            ? {}
            : { loadMigration: candidate.loadMigration.bind(candidate) }),
          ...(code === undefined ? {} : { code }),
          ...(reason === undefined ? {} : { reason }),
        });
      })
      .sort((left, right) => left.manifest.id.localeCompare(right.manifest.id)),
  );
}

function discoveredCatalogOf(
  candidates: readonly PluginCandidate[],
): readonly PluginRuntimeCatalogEntry[] {
  return Object.freeze(
    candidates.map((candidate) =>
      Object.freeze({
        manifest: candidate.manifest,
        source: candidate.source,
        packageRoot: candidate.packageRoot,
        digest: candidate.digest,
        state: 'discovered' as const,
        ...(candidate.loadMigration === undefined
          ? {}
          : { loadMigration: candidate.loadMigration.bind(candidate) }),
      }),
    ),
  );
}

function selectCandidates(
  bundled: readonly PluginCandidate[],
  installed: readonly PluginCandidate[],
  allowInstalledOverride: boolean,
): {
  readonly candidates: readonly PluginCandidate[];
  readonly diagnostics: readonly PluginRuntimeDiagnostic[];
} {
  const selected = new Map(bundled.map((candidate) => [candidate.manifest.id, candidate]));
  const diagnostics: PluginRuntimeDiagnostic[] = [];
  for (const candidate of installed) {
    const existing = selected.get(candidate.manifest.id);
    if (existing !== undefined && !allowInstalledOverride) {
      diagnostics.push(
        Object.freeze({
          source: 'installed' as const,
          code: 'PLUGIN_INSTALLED_OVERRIDE_REJECTED',
          reason: '用户安装插件不得覆盖随发行物提供的同名插件。',
          pluginId: candidate.manifest.id,
          packageRoot: candidate.packageRoot,
        }),
      );
      continue;
    }
    selected.set(candidate.manifest.id, candidate);
  }
  return Object.freeze({
    candidates: Object.freeze([...selected.values()]),
    diagnostics: Object.freeze(diagnostics),
  });
}

export async function startPluginRuntimeHost(
  options: PluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  const bundled =
    options.bundled === undefined
      ? { candidates: [], rejected: [] }
      : await loadBundledPluginCandidates(options.bundled.catalog, options.bundled.root);
  const installed =
    options.installedRoot === undefined
      ? { candidates: [], rejected: [] }
      : await discoverInstalledPlugins(options.installedRoot);
  const selection = selectCandidates(
    bundled.candidates,
    installed.candidates,
    options.allowInstalledOverride ?? false,
  );
  const enabled =
    options.enabled ?? ((manifest: ToposPluginManifest) => manifest.capability.defaultEnabled);
  const blocks =
    options.beforeActivation === undefined
      ? []
      : await options.beforeActivation(discoveredCatalogOf(selection.candidates));
  const blocked = new Map(blocks.map((block) => [block.pluginId, block]));
  const active = selection.candidates.filter(
    (candidate) =>
      !blocked.has(candidate.manifest.id) && enabled(candidate.manifest, candidate.source),
  );
  const disabledPluginIds = selection.candidates
    .filter(
      (candidate) =>
        !blocked.has(candidate.manifest.id) && !enabled(candidate.manifest, candidate.source),
    )
    .map((candidate) => candidate.manifest.id)
    .sort();
  const registry = createPluginContributionRegistry();
  const pipeline = await activateCandidates(active, { contributionSink: registry });
  const diagnostics = [
    ...bundled.rejected.map((rejected) => ({ ...rejected, source: 'bundled' as const })),
    ...installed.rejected.map((rejected) => ({ ...rejected, source: 'installed' as const })),
    ...selection.diagnostics,
  ];
  return Object.freeze({
    registry,
    catalog: catalogOf(selection.candidates, active, pipeline.outcomes, blocked),
    outcomes: pipeline.outcomes,
    diagnostics: Object.freeze(diagnostics),
    disabledPluginIds: Object.freeze(disabledPluginIds),
    revoke: pipeline.revoke,
  });
}
