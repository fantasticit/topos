import type { PluginState } from '@topos/plugin-contract';

import {
  isBundledExecutablePluginCandidate,
  type PluginActivationOutcome,
  type PluginCandidate,
} from './candidate-pipeline.js';
import type {
  PluginPreActivationBlock,
  PluginRuntimeCatalogEntry,
  PluginRuntimeSnapshot,
} from './host-runtime-contract.js';
import type { InstalledPluginLifecycle } from './installed-lifecycle.js';

export interface RuntimePluginVerdict {
  readonly state: PluginState;
  readonly code?: string;
  readonly reason?: string;
}

export interface RuntimeVerdictSource {
  readonly revision: number;
  verdictOf(pluginId: string): RuntimePluginVerdict;
  disabledPluginIds(): readonly string[];
}

export function initialRuntimeVerdictsOf(
  candidates: readonly PluginCandidate[],
  active: readonly PluginCandidate[],
  outcomes: readonly PluginActivationOutcome[],
  blocked: ReadonlyMap<string, PluginPreActivationBlock>,
): ReadonlyMap<string, RuntimePluginVerdict> {
  const outcomesById = new Map(outcomes.map((outcome) => [outcome.pluginId, outcome]));
  const activeIds = new Set(active.map((candidate) => candidate.manifest.id));
  return new Map(
    candidates.map((candidate) => {
      const outcome = outcomesById.get(candidate.manifest.id);
      const block = blocked.get(candidate.manifest.id);
      const code = block?.code ?? outcome?.code;
      const reason = block?.reason ?? outcome?.reason;
      const state =
        block?.state ??
        (activeIds.has(candidate.manifest.id) ? (outcome?.state ?? 'failed') : 'disabled');
      return [
        candidate.manifest.id,
        Object.freeze({
          state,
          ...(code === undefined ? {} : { code }),
          ...(reason === undefined ? {} : { reason }),
        }),
      ];
    }),
  );
}

function catalogOf(
  candidates: readonly PluginCandidate[],
  blocked: ReadonlyMap<string, PluginPreActivationBlock>,
  verdicts: RuntimeVerdictSource,
  compatAuthorityEstablished: boolean,
  installedLifecycle: InstalledPluginLifecycle | undefined,
): readonly PluginRuntimeCatalogEntry[] {
  return Object.freeze(
    candidates
      .map((candidate) => {
        const block = blocked.get(candidate.manifest.id);
        const runtimeVerdict = verdicts.verdictOf(candidate.manifest.id);
        const verdict =
          candidate.source === 'installed' && block?.code === 'PLUGIN_APPROVAL_REQUIRED'
            ? (installedLifecycle?.verdictOf(candidate.manifest.id, candidate.sealedObject) ??
              runtimeVerdict)
            : runtimeVerdict;
        return Object.freeze({
          manifest: candidate.manifest,
          source: candidate.source,
          packageRoot: candidate.packageRoot,
          digest: candidate.digest,
          nativeCapabilities: candidate.nativeCapabilities ?? Object.freeze([]),
          ...(candidate.nativeCapabilityPolicies === undefined
            ? {}
            : { nativeCapabilityPolicies: candidate.nativeCapabilityPolicies }),
          ...(candidate.compatArtifact === undefined
            ? {}
            : { compatArtifact: candidate.compatArtifact }),
          state: verdict.state,
          ...(verdict.code === undefined ? {} : { code: verdict.code }),
          ...(verdict.reason === undefined ? {} : { reason: verdict.reason }),
          ...(!isBundledExecutablePluginCandidate(candidate) ||
          candidate.loadMigration === undefined ||
          block !== undefined
            ? {}
            : { loadMigration: candidate.loadMigration.bind(candidate) }),
          ...(!compatAuthorityEstablished ||
          block !== undefined ||
          !isBundledExecutablePluginCandidate(candidate) ||
          candidate.loadCompat === undefined
            ? {}
            : { loadCompat: candidate.loadCompat.bind(candidate) }),
        });
      })
      .sort((left, right) => left.manifest.id.localeCompare(right.manifest.id)),
  );
}

export class RuntimeSnapshotPublisher {
  #current: PluginRuntimeSnapshot | undefined;
  #controlRevision = -1;
  #lifecycleRevision = -1;

  constructor(
    readonly candidates: readonly PluginCandidate[],
    readonly blocked: ReadonlyMap<string, PluginPreActivationBlock>,
    readonly verdicts: RuntimeVerdictSource,
    readonly compatAuthorityEstablished: boolean,
    readonly installedLifecycle: InstalledPluginLifecycle | undefined,
  ) {}

  snapshot(): PluginRuntimeSnapshot {
    const controlRevision = this.verdicts.revision;
    const lifecycleRevision = this.installedLifecycle?.snapshot().revision ?? 0;
    if (
      this.#current !== undefined &&
      controlRevision === this.#controlRevision &&
      lifecycleRevision === this.#lifecycleRevision
    ) {
      return this.#current;
    }
    const revision =
      this.#current === undefined
        ? Math.max(controlRevision, lifecycleRevision)
        : Math.max(this.#current.revision + 1, controlRevision, lifecycleRevision);
    this.#controlRevision = controlRevision;
    this.#lifecycleRevision = lifecycleRevision;
    this.#current = Object.freeze({
      revision,
      catalog: catalogOf(
        this.candidates,
        this.blocked,
        this.verdicts,
        this.compatAuthorityEstablished,
        this.installedLifecycle,
      ),
      disabledPluginIds: this.verdicts.disabledPluginIds(),
    });
    return this.#current;
  }
}
