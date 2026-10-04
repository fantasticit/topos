import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity, ToposPluginMigrationModule } from '@topos/plugin-node-api';

import type { BundledPluginCatalog } from './bundled-catalog.js';
import { loadBundledPluginCandidates, type BundledPluginLoadOptions } from './bundled-loader.js';
import { activatePlugin, type PluginActivation } from './activation.js';
import {
  activationFailureHasLeaks,
  activationFailureReason,
  PLUGIN_ACTIVATION_ROLLBACK_FAILED,
  PluginReenableBlockedError,
} from './activation-failure.js';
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
import { requiredPluginDependencyClosure, resolvePluginGraph } from './dependency-graph.js';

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
    readonly importModule?: BundledPluginLoadOptions['importModule'];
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
  readonly code?: string | undefined;
  readonly reason?: string | undefined;
  /** 迁移入口与行为启用状态无关；调用方仍须先完成授信与来源所有权校验。 */
  readonly loadMigration?: (() => Promise<ToposPluginMigrationModule>) | undefined;
}

interface PluginCatalogVerdict {
  readonly state: PluginState;
  readonly code?: string;
  readonly reason?: string;
}

function throwCleanupErrors(errors: readonly unknown[], message: string): void {
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, message);
  }
}

function catalogOf(
  candidates: readonly PluginCandidate[],
  active: readonly PluginCandidate[],
  outcomes: readonly PluginActivationOutcome[],
  blocked: ReadonlyMap<string, PluginPreActivationBlock> = new Map(),
  control?: RuntimeActivationControl,
): readonly PluginRuntimeCatalogEntry[] {
  const outcomesById = new Map(outcomes.map((outcome) => [outcome.pluginId, outcome]));
  const activeIds = new Set(active.map((candidate) => candidate.manifest.id));
  return Object.freeze(
    candidates
      .map((candidate) => {
        const outcome = outcomesById.get(candidate.manifest.id);
        const block = blocked.get(candidate.manifest.id);
        const initialCode = block?.code ?? outcome?.code;
        const initialReason = block?.reason ?? outcome?.reason;
        const initialState =
          block?.state ??
          (activeIds.has(candidate.manifest.id) ? (outcome?.state ?? 'failed') : 'disabled');
        const initialVerdict: PluginCatalogVerdict = {
          state: initialState,
          ...(initialCode === undefined ? {} : { code: initialCode }),
          ...(initialReason === undefined ? {} : { reason: initialReason }),
        };
        return Object.freeze({
          manifest: candidate.manifest,
          source: candidate.source,
          packageRoot: candidate.packageRoot,
          digest: candidate.digest,
          get state(): PluginState {
            return control?.verdictOf(candidate.manifest.id, initialVerdict).state ?? initialState;
          },
          get code(): string | undefined {
            return control?.verdictOf(candidate.manifest.id, initialVerdict).code;
          },
          get reason(): string | undefined {
            return control?.verdictOf(candidate.manifest.id, initialVerdict).reason;
          },
          ...(candidate.loadMigration === undefined
            ? {}
            : { loadMigration: candidate.loadMigration.bind(candidate) }),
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
  readonly #dynamicVerdicts = new Map<string, PluginCatalogVerdict>();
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
    const outcomesById = new Map(pipeline.outcomes.map((outcome) => [outcome.pluginId, outcome]));
    for (const candidate of active) {
      if (outcomesById.get(candidate.manifest.id)?.state === 'failed') {
        this.#generations.set(candidate.manifest.id, 1);
        this.identities.set(
          candidate.manifest.id,
          Object.freeze({
            id: candidate.manifest.id,
            version: candidate.manifest.version,
            generation: 1,
          }),
        );
        continue;
      }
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

  verdictOf(pluginId: string, fallback: PluginCatalogVerdict): PluginCatalogVerdict {
    const dynamic = this.#dynamicVerdicts.get(pluginId);
    if (dynamic !== undefined) {
      return dynamic;
    }
    const identity = this.identities.get(pluginId);
    if (identity === undefined) {
      return fallback;
    }
    const generationState = this.registry.generationState(identity);
    if (generationState !== 'active') {
      return { ...fallback, state: generationState };
    }
    const activation = this.#activations.get(pluginId);
    if (activation === undefined) {
      return fallback;
    }
    const activeManifests = [...this.#activations.keys()].flatMap((id) => {
      const candidate = this.#candidatesById.get(id);
      return candidate === undefined ? [] : [candidate.manifest];
    });
    const dependencyIssues = resolvePluginGraph(activeManifests).degraded.filter(
      (issue) => issue.pluginId === pluginId,
    );
    if (dependencyIssues.length > 0) {
      return {
        state: 'degraded',
        code: dependencyIssues[0]?.code ?? 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
        reason: `可选依赖不可用：${dependencyIssues.map((issue) => issue.dependencyId).join('、')}。`,
      };
    }
    if (activation.missingDeclarations.length > 0) {
      return {
        state: 'degraded',
        code: 'PLUGIN_DECLARATION_MISSING',
        reason: `插件声明的贡献未注册：${activation.missingDeclarations.join('、')}。`,
      };
    }
    return { state: 'active' };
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
    const enabled = requiredPluginDependencyClosure(
      [...this.#candidatesById.values()].map((candidate) => candidate.manifest),
      desired,
    );
    const errors: unknown[] = [];
    for (const pluginId of [...this.#orderedIds].reverse()) {
      if (!enabled.has(pluginId)) {
        try {
          await this.#disable(pluginId);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    for (const pluginId of this.#orderedIds) {
      if (enabled.has(pluginId)) {
        try {
          await this.#enable(pluginId);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    throwCleanupErrors(errors, `插件能力切换期间发生 ${String(errors.length)} 个错误。`);
  }

  async #disable(pluginId: string): Promise<void> {
    if (this.blocked.has(pluginId)) {
      this.#dynamicVerdicts.delete(pluginId);
      return;
    }
    const activation = this.#activations.get(pluginId);
    const identity = this.identities.get(pluginId);
    if (activation === undefined) {
      if (
        identity === undefined ||
        this.registry.generationState(identity) !== 'disabled-with-leaks'
      ) {
        this.#dynamicVerdicts.set(pluginId, { state: 'disabled' });
      }
      return;
    }
    let failure: unknown;
    try {
      await activation.revoke();
    } catch (error) {
      failure = error;
    } finally {
      this.#activations.delete(pluginId);
      this.#dynamicVerdicts.delete(pluginId);
    }
    if (failure !== undefined) {
      this.#dynamicVerdicts.set(pluginId, {
        state: 'disabled-with-leaks',
        code: 'PLUGIN_REVOKE_FAILED',
        reason: activationFailureReason(failure),
      });
      throw failure;
    }
  }

  async #enable(pluginId: string): Promise<void> {
    if (this.#activations.has(pluginId) || this.blocked.has(pluginId)) {
      return;
    }
    const previousIdentity = this.identities.get(pluginId);
    const hasLeaks =
      this.#dynamicVerdicts.get(pluginId)?.state === 'disabled-with-leaks' ||
      (previousIdentity !== undefined &&
        this.registry.generationState(previousIdentity) === 'disabled-with-leaks');
    if (hasLeaks) {
      throw new PluginReenableBlockedError(pluginId);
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
    const identity = Object.freeze({
      id: pluginId,
      version: candidate.manifest.version,
      generation,
    });
    this.#generations.set(pluginId, generation);
    this.identities.set(pluginId, identity);
    this.#dynamicVerdicts.set(pluginId, { state: 'activating' });
    try {
      const module = await candidate.load();
      const activation = await activatePlugin({
        manifest: candidate.manifest,
        generation,
        activate: module.activate.bind(module),
        contributionSink: this.registry,
      });
      this.identities.set(pluginId, activation.plugin);
      this.#activations.set(pluginId, activation);
      this.#dynamicVerdicts.delete(pluginId);
    } catch (error) {
      const hasLeaks = activationFailureHasLeaks(error);
      this.registry.failActivation(identity, hasLeaks ? 'disabled-with-leaks' : 'failed');
      this.#activations.delete(pluginId);
      this.#dynamicVerdicts.set(pluginId, {
        state: hasLeaks ? 'disabled-with-leaks' : 'failed',
        code: hasLeaks ? PLUGIN_ACTIVATION_ROLLBACK_FAILED : 'PLUGIN_LOAD_FAILED',
        reason: activationFailureReason(error),
      });
      throw error;
    }
  }

  async #revokeAll(): Promise<void> {
    const errors: unknown[] = [];
    for (const pluginId of [...this.#orderedIds].reverse()) {
      try {
        await this.#disable(pluginId);
      } catch (error) {
        errors.push(error);
      }
    }
    this.#activations.clear();
    try {
      this.revokeCompatibility();
    } catch (error) {
      errors.push(error);
    }
    throwCleanupErrors(errors, `插件 runtime 回收期间发生 ${String(errors.length)} 个错误。`);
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
      : await loadBundledPluginCandidates(options.bundled.catalog, options.bundled.root, {
          importModule: options.bundled.importModule,
        });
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
  const requested = new Set(
    selection.candidates
      .filter(
        (candidate) =>
          !blocked.has(candidate.manifest.id) && enabled(candidate.manifest, candidate.source),
      )
      .map((candidate) => candidate.manifest.id),
  );
  const runnable = requiredPluginDependencyClosure(
    selection.candidates.map((candidate) => candidate.manifest),
    requested,
  );
  const active = selection.candidates.filter(
    (candidate) => !blocked.has(candidate.manifest.id) && runnable.has(candidate.manifest.id),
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
    catalog: catalogOf(selection.candidates, active, pipeline.outcomes, blocked, control),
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
