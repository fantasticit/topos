import type { PluginState, ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginExpertPackageMigrationContribution,
  ToposPluginMigrationModule,
  ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  activatePlugin,
  type PluginActivation,
  type PluginContributionSink,
} from './activation.js';
import { resolvePluginGraph } from './dependency-graph.js';

export type PluginCandidateSource = 'bundled' | 'installed';

export interface PluginCandidate {
  readonly manifest: ToposPluginManifest;
  readonly source: PluginCandidateSource;
  readonly packageRoot: string;
  readonly digest: string;
  load(): Promise<ToposPluginModule>;
  loadMigration?(): Promise<ToposPluginMigrationModule>;
  loadExpertPackageMigration?(entry: string): Promise<PluginExpertPackageMigrationContribution>;
}

export interface PluginActivationOutcome {
  readonly pluginId: string;
  readonly state: Extract<PluginState, 'active' | 'degraded' | 'failed' | 'unavailable'>;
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function unavailable(pluginId: string, code: string, reason: string): PluginActivationOutcome {
  return Object.freeze({ pluginId, state: 'unavailable', code, reason, contributionKeys: [] });
}

function failed(pluginId: string, error: unknown): PluginActivationOutcome {
  return Object.freeze({
    pluginId,
    state: 'failed',
    code: 'PLUGIN_LOAD_FAILED',
    reason: messageOf(error),
    contributionKeys: [],
  });
}

function active(activation: PluginActivation): PluginActivationOutcome {
  const contributionKeys = Object.freeze(
    activation.registrations.map((one) => `${one.contributionKind}:${one.contributionId}`).sort(),
  );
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

export async function activateCandidates(
  candidates: readonly PluginCandidate[],
  options: PluginPipelineOptions = {},
): Promise<PluginPipelineResult> {
  const graph = resolvePluginGraph(candidates.map((one) => one.manifest));
  const candidatesById = new Map(candidates.map((one) => [one.manifest.id, one]));
  const outcomes = new Map<string, PluginActivationOutcome>();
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
      outcomes.set(manifest.id, active(activation));
    } catch (error) {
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
