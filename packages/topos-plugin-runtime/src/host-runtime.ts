import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginIdentity } from '@topos/plugin-node-api';

import { loadBundledPluginCandidates } from './bundled-loader.js';
import { activatePlugin, type PluginActivation } from './activation.js';
import {
  activationFailureHasLeaks,
  activationFailureReason,
  LocalPluginCleanupError,
  PLUGIN_ACTIVATION_ROLLBACK_FAILED,
  PluginReenableBlockedError,
} from './activation-failure.js';
import {
  activateCandidates,
  optionalDependencyNote,
  type PluginCandidate,
  type PluginPipelineResult,
} from './candidate-pipeline.js';
import {
  createPluginContributionRegistry,
  type PluginContributionRegistry,
} from './contribution-registry.js';
import type {
  PluginPreActivationBlock,
  PluginRuntimeHost,
  PluginRuntimeHostOptions,
} from './host-runtime-contract.js';
import { requiredPluginDependencyClosure, resolvePluginGraph } from './dependency-graph.js';
import {
  activationBlocksOf,
  executableCompatibilityCandidatesOf,
} from './native-capability-policy.js';
import { loadLocalPluginCandidates } from './local-plugin-loader.js';
import { pluginProtocolBlocks } from './protocol-negotiation.js';
import { registerStaticCompatibilities } from './static-compatibilities.js';
import {
  initialRuntimeVerdictsOf,
  RuntimeSnapshotPublisher,
  type RuntimePluginVerdict,
} from './runtime-snapshot.js';

export type {
  PluginPreActivationBlock,
  PluginRuntimeCatalogEntry,
  PluginRuntimeDiagnostic,
  PluginRuntimeHost,
  PluginRuntimeHostOptions,
  PluginRuntimeSnapshot,
  PluginStartupTraceListener,
} from './host-runtime-contract.js';

function throwCleanupErrors(errors: readonly unknown[], message: string): void {
  if (errors.length === 0) {
    return;
  }
  throw errors.length === 1 ? errors[0] : new AggregateError(errors, message);
}

class RuntimeActivationControl {
  readonly identities = new Map<string, PluginIdentity>();
  readonly #activations = new Map<string, PluginActivation>();
  readonly #candidatesById: ReadonlyMap<string, PluginCandidate>;
  readonly #orderedIds: readonly string[];
  readonly #generations: Map<string, number>;
  readonly #currentVerdicts: Map<string, RuntimePluginVerdict>;
  readonly #pending: Set<string>;
  #revision = 0;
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
    initialVerdicts: ReadonlyMap<string, RuntimePluginVerdict>,
    pending: ReadonlySet<string>,
    readonly trace: ((line: string) => void) | undefined,
  ) {
    this.#candidatesById = new Map(
      candidates.map((candidate) => [candidate.manifest.id, candidate]),
    );
    this.#orderedIds = resolvePluginGraph(
      candidates.map((candidate) => candidate.manifest),
    ).ordered.map((manifest) => manifest.id);
    this.#generations = new Map(candidates.map((candidate) => [candidate.manifest.id, 0]));
    this.#currentVerdicts = new Map(initialVerdicts);
    this.#pending = new Set(pending);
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
    this.#reconcileVerdicts(false);
  }

  get revision(): number {
    return this.#revision;
  }

  disabledPluginIds(): readonly string[] {
    return Object.freeze(
      [...this.#candidatesById.keys()].filter((id) => !this.#activations.has(id)).sort(),
    );
  }

  verdictOf(pluginId: string): RuntimePluginVerdict {
    const verdict = this.#currentVerdicts.get(pluginId);
    if (verdict === undefined) {
      throw new Error(`插件 ${pluginId} 不在 runtime verdict 表中。`);
    }
    return verdict;
  }

  #activeVerdictOf(pluginId: string, activation: PluginActivation): RuntimePluginVerdict {
    const activeManifests = [...this.#activations.keys()].flatMap((id) => {
      const candidate = this.#candidatesById.get(id);
      return candidate === undefined ? [] : [candidate.manifest];
    });
    const dependencyIssues = resolvePluginGraph(activeManifests).degraded.filter(
      (issue) => issue.pluginId === pluginId,
    );
    if (activation.missingDeclarations.length > 0) {
      return {
        state: 'degraded',
        code: 'PLUGIN_DECLARATION_MISSING',
        reason: `插件声明的贡献未注册：${activation.missingDeclarations.join('、')}。`,
      };
    }
    return { state: 'active', ...(optionalDependencyNote(dependencyIssues) ?? {}) };
  }

  #setVerdict(pluginId: string, verdict: RuntimePluginVerdict, publish = true): void {
    const previous = this.#currentVerdicts.get(pluginId);
    if (
      previous?.state === verdict.state &&
      previous.code === verdict.code &&
      previous.reason === verdict.reason
    ) {
      return;
    }
    this.#currentVerdicts.set(pluginId, Object.freeze(verdict));
    if (publish) {
      this.#revision += 1;
    }
  }

  #reconcileVerdicts(publish = true): void {
    for (const [pluginId] of this.#candidatesById) {
      if (this.blocked.has(pluginId) || this.#pending.has(pluginId)) {
        continue;
      }
      const activation = this.#activations.get(pluginId);
      if (activation !== undefined) {
        this.#setVerdict(pluginId, this.#activeVerdictOf(pluginId, activation), publish);
        continue;
      }
      const current = this.verdictOf(pluginId);
      const identity = this.identities.get(pluginId);
      if (
        identity !== undefined &&
        this.registry.generationState(identity) === 'disabled-with-leaks'
      ) {
        this.#setVerdict(pluginId, { ...current, state: 'disabled-with-leaks' }, publish);
        continue;
      }
      if (current.state === 'failed' || current.state === 'disabled-with-leaks') {
        continue;
      }
      this.#setVerdict(pluginId, { state: 'disabled' }, publish);
    }
  }

  setEnabledPluginIds(
    pluginIds: ReadonlySet<string>,
    request?: Parameters<PluginRuntimeHost['setEnabledPluginIds']>[1],
  ): Promise<void> {
    const desired = new Set(pluginIds);
    this.#pendingSwitches += 1;
    const operation = this.#switching.then(() => this.#switch(desired, request));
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

  async #switch(
    desired: ReadonlySet<string>,
    request: Parameters<PluginRuntimeHost['setEnabledPluginIds']>[1],
  ): Promise<void> {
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
      const unrelatedLocal =
        request !== undefined &&
        request.pluginId !== pluginId &&
        this.#candidatesById.get(pluginId)?.source === 'local';
      const failed = this.#currentVerdicts.get(pluginId)?.state === 'failed';
      const skipFailedLocal = unrelatedLocal && request.pluginId !== undefined && failed;
      if (enabled.has(pluginId) && !skipFailedLocal) {
        try {
          await this.#enable(pluginId);
        } catch (error) {
          if (unrelatedLocal) {
            this.trace?.(`本地插件 ${pluginId} 未能激活：${activationFailureReason(error)}`);
          } else {
            errors.push(error);
          }
        }
      }
    }
    this.#pending.clear();
    this.#reconcileVerdicts();
    throwCleanupErrors(errors, `插件能力切换期间发生 ${String(errors.length)} 个错误。`);
  }

  async #disable(pluginId: string): Promise<void> {
    if (this.blocked.has(pluginId)) {
      return;
    }
    const activation = this.#activations.get(pluginId);
    const identity = this.identities.get(pluginId);
    if (activation === undefined) {
      if (
        this.verdictOf(pluginId).state !== 'disabled-with-leaks' &&
        (identity === undefined ||
          this.registry.generationState(identity) !== 'disabled-with-leaks')
      ) {
        this.#setVerdict(pluginId, { state: 'disabled' });
      }
      return;
    }
    let failure: unknown;
    const revoking = activation.revoke();
    this.#setVerdict(pluginId, { state: 'draining' });
    try {
      await revoking;
    } catch (error) {
      failure = error;
    } finally {
      this.#activations.delete(pluginId);
    }
    if (failure !== undefined) {
      this.#setVerdict(pluginId, {
        state: 'disabled-with-leaks',
        code: 'PLUGIN_REVOKE_FAILED',
        reason: activationFailureReason(failure),
      });
      throw this.#cleanupErrorOf(pluginId, failure);
    }
    this.#setVerdict(pluginId, { state: 'disabled' });
  }

  async #enable(pluginId: string): Promise<void> {
    if (this.#activations.has(pluginId) || this.blocked.has(pluginId)) {
      return;
    }
    const previousIdentity = this.identities.get(pluginId);
    const hasLeaks =
      this.#currentVerdicts.get(pluginId)?.state === 'disabled-with-leaks' ||
      (previousIdentity !== undefined &&
        this.registry.generationState(previousIdentity) === 'disabled-with-leaks');
    if (hasLeaks) {
      throw this.#cleanupErrorOf(pluginId, new PluginReenableBlockedError(pluginId));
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
    this.#setVerdict(pluginId, { state: 'activating' });
    const startedAt = performance.now();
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
      this.#setVerdict(pluginId, this.#activeVerdictOf(pluginId, activation));
      this.trace?.(
        `插件 ${pluginId}：激活完成，耗时 ${String(Math.round(performance.now() - startedAt))}ms`,
      );
    } catch (error) {
      const hasLeaks = activationFailureHasLeaks(error);
      this.registry.failActivation(identity, hasLeaks ? 'disabled-with-leaks' : 'failed');
      this.#activations.delete(pluginId);
      this.#setVerdict(pluginId, {
        state: hasLeaks ? 'disabled-with-leaks' : 'failed',
        code: hasLeaks ? PLUGIN_ACTIVATION_ROLLBACK_FAILED : 'PLUGIN_LOAD_FAILED',
        reason: activationFailureReason(error),
      });
      throw hasLeaks ? this.#cleanupErrorOf(pluginId, error) : error;
    }
  }

  #cleanupErrorOf(pluginId: string, error: unknown): unknown {
    return this.#candidatesById.get(pluginId)?.source === 'local'
      ? new LocalPluginCleanupError(pluginId, error)
      : error;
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

function createRuntimeState(
  candidates: readonly PluginCandidate[],
  active: readonly PluginCandidate[],
  blocked: ReadonlyMap<string, PluginPreActivationBlock>,
  registry: PluginContributionRegistry,
  pipeline: PluginPipelineResult,
  revokeCompatibility: () => void,
  deferred: boolean,
  trace: ((line: string) => void) | undefined,
) {
  const pending = new Set(deferred ? active.map((candidate) => candidate.manifest.id) : []);
  const verdicts = new Map(
    [...initialRuntimeVerdictsOf(candidates, active, pipeline.outcomes, blocked)].map(
      ([id, verdict]) => [
        id,
        pending.has(id) ? Object.freeze({ state: 'activating' as const }) : verdict,
      ],
    ),
  );
  const control = new RuntimeActivationControl(
    candidates,
    active,
    blocked,
    registry,
    pipeline,
    revokeCompatibility,
    verdicts,
    pending,
    trace,
  );
  return Object.freeze({
    control,
    snapshots: new RuntimeSnapshotPublisher(candidates, blocked, control),
  });
}

export async function startPluginRuntimeHost(
  options: PluginRuntimeHostOptions,
): Promise<PluginRuntimeHost> {
  await options.beforeDiscovery?.();
  const discoveryStartedAt = performance.now();
  const bundled =
    options.bundled === undefined
      ? { candidates: [], rejected: [] }
      : await loadBundledPluginCandidates(options.bundled.catalog, options.bundled.root, {
          importModule: options.bundled.importModule,
          contentVerification: options.bundled.contentVerification,
        });
  const local =
    options.localRoot === undefined
      ? { candidates: [], rejected: [] }
      : await loadLocalPluginCandidates(
          options.localRoot,
          options.bundled?.catalog.entries.map((entry) => entry.manifest) ?? [],
        );
  const candidates = [...bundled.candidates, ...local.candidates];
  const diagnostics = [
    ...bundled.rejected.map((rejected) => ({ ...rejected, source: 'bundled' as const })),
    ...local.rejected,
  ];
  options.onStartupTrace?.(
    `插件发现完成：候选 ${String(candidates.length)} 个，拒绝 ${String(diagnostics.length)} 个，` +
      `耗时 ${String(Math.round(performance.now() - discoveryStartedAt))}ms`,
  );
  const enabled =
    options.enabled ?? ((manifest: ToposPluginManifest) => manifest.capability.defaultEnabled);
  const protocolBlocks = pluginProtocolBlocks(candidates);
  const blocked = await activationBlocksOf(candidates, protocolBlocks, options.beforeActivation);
  const manifests = candidates.map((candidate) => candidate.manifest);
  const requested = new Set(
    candidates
      .filter(
        (candidate) =>
          !blocked.has(candidate.manifest.id) &&
          enabled(candidate.manifest, candidate.source, manifests),
      )
      .map((candidate) => candidate.manifest.id),
  );
  const runnable = requiredPluginDependencyClosure(
    candidates.map((candidate) => candidate.manifest),
    requested,
  );
  const active = candidates.filter(
    (candidate) => !blocked.has(candidate.manifest.id) && runnable.has(candidate.manifest.id),
  );
  const registry = createPluginContributionRegistry(
    options.onProjectionDropped === undefined
      ? {}
      : { onProjectionDropped: options.onProjectionDropped },
  );
  for (const candidate of candidates) {
    registry.declareManifest(candidate.manifest);
  }
  const revokeCompatibility = registerStaticCompatibilities(
    registry,
    executableCompatibilityCandidatesOf(candidates, blocked),
  );
  const deferred = options.deferActivation === true;
  const pipeline = await activateCandidates(deferred ? [] : active, {
    contributionSink: registry,
    ...(options.onStartupTrace === undefined ? {} : { onStartupTrace: options.onStartupTrace }),
  });
  const { control, snapshots } = createRuntimeState(
    candidates,
    active,
    blocked,
    registry,
    pipeline,
    revokeCompatibility,
    deferred,
    options.onStartupTrace,
  );
  const runtime: PluginRuntimeHost = {
    registry,
    get catalog() {
      return snapshots.snapshot().catalog;
    },
    outcomes: pipeline.outcomes,
    diagnostics: Object.freeze(diagnostics),
    get disabledPluginIds() {
      return snapshots.snapshot().disabledPluginIds;
    },
    snapshot() {
      return snapshots.snapshot();
    },
    setEnabledPluginIds(pluginIds, request) {
      return control.setEnabledPluginIds(pluginIds, request);
    },
    revoke() {
      return control.revoke();
    },
  };
  return Object.freeze(runtime);
}
