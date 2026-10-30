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
import {
  activationFailureHasLeaks,
  activationFailureReason,
  PLUGIN_ACTIVATION_ROLLBACK_FAILED,
} from './activation-failure.js';
import { resolvePluginGraph, type PluginDependencyIssue } from './dependency-graph.js';
import { nativeCapabilityUnavailable } from './native-capability-policy.js';
import { schedulePluginImports, type PluginImportResult } from './plugin-import-schedule.js';
import { pluginProtocolIncompatibility } from './protocol-negotiation.js';

/** 插件只认发行 catalog（design §23.2）；非内置安装来源已删除。 */
export type PluginCandidateSource = 'bundled';

interface PluginCandidateBase {
  readonly manifest: ToposPluginManifest;
  readonly source: PluginCandidateSource;
  readonly packageRoot: string;
  readonly digest: string;
  /** 部署来源允许继续请求的原生能力；不是 executable 执行授权。 */
  readonly nativeCapabilities?: readonly string[] | undefined;
  /** 发行 profile 提供的只读原生能力 ceiling；不得从 manifest 推导。 */
  readonly nativeCapabilityPolicies?: Readonly<Record<string, unknown>> | undefined;
}

export interface BundledExecutablePluginCandidate extends PluginCandidateBase {
  readonly source: 'bundled';
  load(): Promise<ToposPluginModule>;
  loadMigration?(): Promise<ToposPluginMigrationModule>;
  loadExpertPackageMigration?(entry: string): Promise<PluginExpertPackageMigrationContribution>;
}

export type PluginCandidate = BundledExecutablePluginCandidate;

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
  /** 同时在途的插件入口 import 上限；缺省 `PLUGIN_IMPORT_CONCURRENCY`。 */
  readonly importConcurrency?: number;
}

function unavailable(pluginId: string, code: string, reason: string): PluginActivationOutcome {
  return Object.freeze({ pluginId, state: 'unavailable', code, reason, contributionKeys: [] });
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

export function optionalDependencyNote(
  issues: readonly PluginDependencyIssue[],
): { readonly code: string; readonly reason: string } | undefined {
  const first = issues[0];
  if (first === undefined) {
    return undefined;
  }
  const ids = issues.map((one) => one.dependencyId).join('、');
  return {
    code: first.code,
    reason: `可选依赖未启用或版本不符：${ids}。依赖它的部分能力暂不可用，其余功能不受影响。`,
  };
}

function active(
  activation: PluginActivation,
  dependencyIssues: readonly PluginDependencyIssue[],
): PluginActivationOutcome {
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
  /* 可选依赖缺席不算降级：插件照常 active，只把说明留在 code/reason 里供诊断。 */
  const optionalNote = optionalDependencyNote(dependencyIssues);
  return Object.freeze({
    pluginId: activation.plugin.id,
    state: 'active',
    contributionKeys,
    ...(optionalNote ?? {}),
  });
}

function activated(outcome: PluginActivationOutcome | undefined): boolean {
  return outcome?.state === 'active' || outcome?.state === 'degraded';
}

/** 把调度器的落定结果还原成串行时 `await candidate.load()` 的语义：失败就抛出原错误。 */
async function importedModule(
  pending: Promise<PluginImportResult> | undefined,
): Promise<ToposPluginModule> {
  const result = await pending;
  if (result?.kind === 'loaded') {
    return result.module;
  }
  if (result?.kind === 'failed') {
    throw result.error;
  }
  /* 必需依赖 import 失败时依赖方被跳过；走到这里说明依赖判定与调度不一致，按入口失败处理。 */
  throw new Error('插件入口未加载：必需依赖的入口加载失败。');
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

  /* import 按依赖分层并发进行；激活仍按拓扑序逐个进行，注册表与诊断顺序与串行时相同。 */
  const imports = schedulePluginImports(graph.ordered, candidatesById, options.importConcurrency);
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
      const module = await importedModule(imports.get(manifest.id));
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

  /* 依赖方的 import 可能先于被依赖方 activate() 失败就已发出；管线返回前等它们落定，不留迟到的模块求值。 */
  await Promise.all(imports.values());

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
