import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog } from './bundled-catalog.js';
import { loadBundledPluginCandidates } from './bundled-loader.js';
import { activatePlugin, type PluginActivation } from './activation.js';
import {
  activateCandidates,
  type PluginActivationOutcome,
  type PluginCandidate,
  type PluginCandidateSource,
  type PluginPipelineResult,
} from './candidate-pipeline.js';
import {
  createPluginContributionRegistry,
  type PluginContributionRegistry,
} from './contribution-registry.js';
import { discoverInstalledPlugins } from './installed-discovery.js';
import { registerStaticExpertPackageMigrations } from './expert-package-migrations.js';
import { resolvePluginGraph } from './dependency-graph.js';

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
  setEnabledPluginIds(pluginIds: ReadonlySet<string>): Promise<void>;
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
  registry?: PluginContributionRegistry,
  identities: ReadonlyMap<string, PluginIdentity> = new Map(),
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
        const initialState =
          block?.state ??
          (activeIds.has(candidate.manifest.id) ? (outcome?.state ?? 'failed') : 'disabled');
        return Object.freeze({
          manifest: candidate.manifest,
          source: candidate.source,
          packageRoot: candidate.packageRoot,
          digest: candidate.digest,
          get state(): PluginState {
            const identity = identities.get(candidate.manifest.id);
            if (identity === undefined || registry === undefined) {
              return initialState;
            }
            const state = registry.generationState(identity);
            if (state !== 'active') {
              return state;
            }
            return activeIds.has(candidate.manifest.id) ? initialState : 'active';
          },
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

class RuntimeActivationControl {
  readonly identities = new Map<string, PluginIdentity>();
  readonly #activations = new Map<string, PluginActivation>();
  readonly #candidatesById: ReadonlyMap<string, PluginCandidate>;
  readonly #orderedIds: readonly string[];
  readonly #generations: Map<string, number>;
  #switching: Promise<void> = Promise.resolve();
  #pendingSwitches = 0;
  #closing: Promise<void> | undefined;

  constructor(
    candidates: readonly PluginCandidate[],
    active: readonly PluginCandidate[],
    readonly blocked: ReadonlyMap<string, PluginPreActivationBlock>,
    readonly registry: PluginContributionRegistry,
    readonly pipeline: PluginPipelineResult,
    readonly revokeCompatibility: () => void,
  ) {
    this.#candidatesById = new Map(
      candidates.map((candidate) => [candidate.manifest.id, candidate]),
    );
    this.#orderedIds = resolvePluginGraph(
      candidates.map((candidate) => candidate.manifest),
    ).ordered.map((manifest) => manifest.id);
    this.#generations = new Map(candidates.map((candidate) => [candidate.manifest.id, 0]));
    for (const candidate of active) {
      const activation = pipeline.activation(candidate.manifest.id);
      if (activation === undefined) {
        continue;
      }
      this.#generations.set(candidate.manifest.id, activation.plugin.generation);
      this.identities.set(candidate.manifest.id, activation.plugin);
      this.#activations.set(candidate.manifest.id, activation);
    }
  }

  disabledPluginIds(): readonly string[] {
    return Object.freeze(
      [...this.#candidatesById.keys()].filter((id) => !this.#activations.has(id)).sort(),
    );
  }

  setEnabledPluginIds(pluginIds: ReadonlySet<string>): Promise<void> {
    const desired = new Set(pluginIds);
    this.#pendingSwitches += 1;
    const operation = this.#switching.then(() => this.#switch(desired));
    this.#switching = operation
      .catch(() => undefined)
      .finally(() => {
        this.#pendingSwitches -= 1;
      });
    return operation;
  }

  revoke(): Promise<void> {
    this.#closing ??=
      this.#pendingSwitches > 0 ? this.#switching.then(() => this.#revokeAll()) : this.#revokeAll();
    return this.#closing;
  }

  async #switch(desired: ReadonlySet<string>): Promise<void> {
    if (this.#closing !== undefined) {
      return;
    }
    for (const pluginId of [...this.#orderedIds].reverse()) {
      if (!desired.has(pluginId)) {
        await this.#disable(pluginId);
      }
    }
    for (const pluginId of this.#orderedIds) {
      if (desired.has(pluginId)) {
        await this.#enable(pluginId);
      }
    }
  }

  async #disable(pluginId: string): Promise<void> {
    const activation = this.#activations.get(pluginId);
    if (activation === undefined) {
      return;
    }
    await activation.revoke();
    this.#activations.delete(pluginId);
  }

  async #enable(pluginId: string): Promise<void> {
    if (this.#activations.has(pluginId) || this.blocked.has(pluginId)) {
      return;
    }
    const candidate = this.#candidatesById.get(pluginId);
    if (candidate === undefined) {
      return;
    }
    const dependencyMissing = candidate.manifest.capability.dependencies.some(
      (dependency) => dependency.required && !this.#activations.has(dependency.id),
    );
    if (dependencyMissing) {
      return;
    }
    const generation = (this.#generations.get(pluginId) ?? 0) + 1;
    const module = await candidate.load();
    const activation = await activatePlugin({
      manifest: candidate.manifest,
      generation,
      activate: module.activate.bind(module),
      contributionSink: this.registry,
    });
    this.#generations.set(pluginId, generation);
    this.identities.set(pluginId, activation.plugin);
    this.#activations.set(pluginId, activation);
  }

  async #revokeAll(): Promise<void> {
    for (const pluginId of [...this.#orderedIds].reverse()) {
      await this.#activations.get(pluginId)?.revoke();
    }
    this.#activations.clear();
    this.revokeCompatibility();
  }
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
  const registry = createPluginContributionRegistry();
  const revokeCompatibility = registerStaticExpertPackageMigrations(registry, selection.candidates);
  const pipeline = await activateCandidates(active, { contributionSink: registry });
  const control = new RuntimeActivationControl(
    selection.candidates,
    active,
    blocked,
    registry,
    pipeline,
    revokeCompatibility,
  );
  const diagnostics = [
    ...bundled.rejected.map((rejected) => ({ ...rejected, source: 'bundled' as const })),
    ...installed.rejected.map((rejected) => ({ ...rejected, source: 'installed' as const })),
    ...selection.diagnostics,
  ];
  const runtime: PluginRuntimeHost = {
    registry,
    catalog: catalogOf(
      selection.candidates,
      active,
      pipeline.outcomes,
      blocked,
      registry,
      control.identities,
    ),
    outcomes: pipeline.outcomes,
    diagnostics: Object.freeze(diagnostics),
    get disabledPluginIds() {
      return control.disabledPluginIds();
    },
    setEnabledPluginIds(pluginIds: ReadonlySet<string>) {
      return control.setEnabledPluginIds(pluginIds);
    },
    revoke() {
      return control.revoke();
    },
  };
  return Object.freeze(runtime);
}
