import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginExpertPackageMigrationContribution,
  ToposPluginMigrationModule,
  ToposPluginModule,
} from '@topos/plugin-node-api';

import type { InstalledSealedObjectReference } from './installed-object-format.js';

import {
  activatePlugin,
  type PluginActivation,
  type PluginContributionSink,
} from './activation.js';
import {
  activationFailureHasLeaks,
  activationFailureReason,
  PLUGIN_ACTIVATION_ROLLBACK_FAILED,
} from './activation-failure.js';
import { resolvePluginGraph, type PluginDependencyIssue } from './dependency-graph.js';
import { nativeCapabilityUnavailable } from './native-capability-policy.js';
import { pluginProtocolIncompatibility } from './protocol-negotiation.js';

export type PluginCandidateSource = 'bundled' | 'installed';

/** 宿主从自包含 capsule 入口路径与原始字节计算的身份；event/tool 共用。 */
export interface PluginCompatArtifactIdentity {
  readonly version: string;
  readonly digest: string;
}

interface PluginCandidateBase {
  readonly manifest: ToposPluginManifest;
  readonly source: PluginCandidateSource;
  readonly packageRoot: string;
  readonly digest: string;
  /** 部署来源允许继续请求的原生能力；不是 executable 执行授权。 */
  readonly nativeCapabilities?: readonly string[] | undefined;
  /** 发行 profile 提供的只读原生能力 ceiling；不得从 manifest 推导。 */
  readonly nativeCapabilityPolicies?: Readonly<Record<string, unknown>> | undefined;
  readonly compatArtifact?: PluginCompatArtifactIdentity | undefined;
}

export interface InstalledPluginCandidate extends PluginCandidateBase {
  readonly source: 'installed';
  readonly sealedObject?: InstalledSealedObjectReference | undefined;
}

export interface BundledExecutablePluginCandidate extends PluginCandidateBase {
  readonly source: 'bundled';
  loadCompat?(): Promise<unknown>;
  load(): Promise<ToposPluginModule>;
  loadMigration?(): Promise<ToposPluginMigrationModule>;
  loadExpertPackageMigration?(entry: string): Promise<PluginExpertPackageMigrationContribution>;
}

export type PluginCandidate = InstalledPluginCandidate | BundledExecutablePluginCandidate;

export function isBundledExecutablePluginCandidate(
  candidate: PluginCandidate,
): candidate is BundledExecutablePluginCandidate {
  return candidate.source === 'bundled';
}

export interface PluginActivationOutcome {
  readonly pluginId: string;
  readonly state: Extract<
    PluginState,
    'active' | 'degraded' | 'failed' | 'incompatible' | 'unavailable'
  >;
  readonly contributionKeys: readonly string[];
  readonly code?: string;
  readonly reason?: string;
  readonly missingDeclarations?: readonly string[];
}

export interface PluginPipelineResult {
  readonly outcomes: readonly PluginActivationOutcome[];
  activation(pluginId: string): PluginActivation | undefined;
  revoke(): Promise<void>;
}

export interface PluginPipelineOptions {
  readonly contributionSink?: PluginContributionSink;
}

function unavailable(pluginId: string, code: string, reason: string): PluginActivationOutcome {
  return Object.freeze({ pluginId, state: 'unavailable', code, reason, contributionKeys: [] });
}

export function installedExecutorUnavailable(pluginId: string): PluginActivationOutcome {
  return unavailable(
    pluginId,
    'PLUGIN_INSTALLED_EXECUTOR_UNAVAILABLE',
    '用户安装插件尚未建立受控执行器，不能在主进程执行。',
  );
}

function nativeEligibleCandidates(
  candidates: readonly PluginCandidate[],
  outcomes: Map<string, PluginActivationOutcome>,
): readonly PluginCandidate[] {
  return candidates.filter((candidate) => {
    const block = nativeCapabilityUnavailable(candidate);
    if (block === undefined) {
      return true;
    }
    outcomes.set(candidate.manifest.id, block);
    return false;
  });
}

function failed(pluginId: string, error: unknown): PluginActivationOutcome {
  return Object.freeze({
    pluginId,
    state: 'failed',
    code: activationFailureHasLeaks(error)
      ? PLUGIN_ACTIVATION_ROLLBACK_FAILED
      : 'PLUGIN_LOAD_FAILED',
    reason: activationFailureReason(error),
    contributionKeys: [],
  });
}

function active(
  activation: PluginActivation,
  dependencyIssues: readonly PluginDependencyIssue[],
): PluginActivationOutcome {
  const contributionKeys = Object.freeze(
    activation.registrations.map((one) => `${one.contributionKind}:${one.contributionId}`).sort(),
  );
  if (dependencyIssues.length > 0) {
    const first = dependencyIssues[0];
    const dependencyIds = dependencyIssues.map((one) => one.dependencyId).join('、');
    return Object.freeze({
      pluginId: activation.plugin.id,
      state: 'degraded',
      code: first?.code ?? 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
      reason: `可选依赖不可用：${dependencyIds}。`,
      contributionKeys,
      ...(activation.missingDeclarations.length === 0
        ? {}
        : { missingDeclarations: activation.missingDeclarations }),
    });
  }
  if (activation.missingDeclarations.length > 0) {
    return Object.freeze({
      pluginId: activation.plugin.id,
      state: 'degraded',
      code: 'PLUGIN_DECLARATION_MISSING',
      reason: `插件声明的贡献未注册：${activation.missingDeclarations.join('、')}。`,
      contributionKeys,
      missingDeclarations: activation.missingDeclarations,
    });
  }
  return Object.freeze({
    pluginId: activation.plugin.id,
    state: 'active',
    contributionKeys,
  });
}

function activated(outcome: PluginActivationOutcome | undefined): boolean {
  return outcome?.state === 'active' || outcome?.state === 'degraded';
}

function blocksInstalledCandidate(
  candidate: PluginCandidate,
  outcomes: Map<string, PluginActivationOutcome>,
): candidate is InstalledPluginCandidate {
  if (isBundledExecutablePluginCandidate(candidate)) {
    return false;
  }
  outcomes.set(candidate.manifest.id, installedExecutorUnavailable(candidate.manifest.id));
  return true;
}

export async function activateCandidates(
  candidates: readonly PluginCandidate[],
  options: PluginPipelineOptions = {},
): Promise<PluginPipelineResult> {
  const outcomes = new Map<string, PluginActivationOutcome>();
  const compatibleCandidates = candidates.filter((candidate) => {
    const incompatibility = pluginProtocolIncompatibility(candidate.manifest);
    if (incompatibility === undefined) {
      return true;
    }
    outcomes.set(
      candidate.manifest.id,
      Object.freeze({
        pluginId: candidate.manifest.id,
        ...incompatibility,
        contributionKeys: Object.freeze([]),
      }),
    );
    return false;
  });
  const eligibleCandidates = nativeEligibleCandidates(compatibleCandidates, outcomes);
  const graph = resolvePluginGraph(eligibleCandidates.map((one) => one.manifest));
  const candidatesById = new Map(eligibleCandidates.map((one) => [one.manifest.id, one]));
  for (const blocked of graph.blocked) {
    outcomes.set(
      blocked.pluginId,
      unavailable(blocked.pluginId, blocked.code, `依赖 ${blocked.dependencyId} 不可用。`),
    );
  }

  const activations: PluginActivation[] = [];
  for (const manifest of graph.ordered) {
    const dependencyFailure = manifest.capability.dependencies.find(
      (one) => one.required && !activated(outcomes.get(one.id)),
    );
    if (dependencyFailure !== undefined) {
      outcomes.set(
        manifest.id,
        unavailable(
          manifest.id,
          'PLUGIN_DEPENDENCY_UNAVAILABLE',
          `依赖 ${dependencyFailure.id} 未激活。`,
        ),
      );
      continue;
    }
    const candidate = candidatesById.get(manifest.id);
    if (candidate === undefined) {
      outcomes.set(
        manifest.id,
        unavailable(manifest.id, 'PLUGIN_CANDIDATE_MISSING', '候选入口不存在。'),
      );
      continue;
    }
    if (blocksInstalledCandidate(candidate, outcomes)) {
      continue;
    }
    try {
      const module = await candidate.load();
      const activation = await activatePlugin({
        manifest,
        generation: 1,
        activate: module.activate.bind(module),
        ...(options.contributionSink === undefined
          ? {}
          : { contributionSink: options.contributionSink }),
      });
      activations.push(activation);
      outcomes.set(
        manifest.id,
        active(
          activation,
          graph.degraded.filter((issue) => issue.pluginId === manifest.id),
        ),
      );
    } catch (error) {
      options.contributionSink?.failActivation?.(
        { id: manifest.id, version: manifest.version, generation: 1 },
        activationFailureHasLeaks(error) ? 'disabled-with-leaks' : 'failed',
      );
      outcomes.set(manifest.id, failed(manifest.id, error));
    }
  }

  let revoking: Promise<void> | undefined;
  return Object.freeze({
    outcomes: Object.freeze(
      [...outcomes.values()].sort((left, right) => left.pluginId.localeCompare(right.pluginId)),
    ),
    activation(pluginId: string) {
      return activations.find((activation) => activation.plugin.id === pluginId);
    },
    revoke() {
      revoking ??= (async () => {
        for (const activation of [...activations].reverse()) {
          await activation.revoke();
        }
      })();
      return revoking;
    },
  });
}
