import type { ToposPluginManifest } from '@topos/plugin-contract';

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
}

export interface PluginRuntimeHost {
  readonly registry: PluginContributionRegistry;
  readonly outcomes: readonly PluginActivationOutcome[];
  readonly diagnostics: readonly PluginRuntimeDiagnostic[];
  readonly disabledPluginIds: readonly string[];
  revoke(): Promise<void>;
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
  const active = selection.candidates.filter((candidate) =>
    enabled(candidate.manifest, candidate.source),
  );
  const disabledPluginIds = selection.candidates
    .filter((candidate) => !active.includes(candidate))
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
    outcomes: pipeline.outcomes,
    diagnostics: Object.freeze(diagnostics),
    disabledPluginIds: Object.freeze(disabledPluginIds),
    revoke: pipeline.revoke,
  });
}
