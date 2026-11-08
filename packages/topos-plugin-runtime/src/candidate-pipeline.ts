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

export type PluginCandidateSource = 'bundled' | 'local';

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

interface ExecutablePluginCandidate extends PluginCandidateBase {
  load(): Promise<ToposPluginModule>;
  loadMigration?(): Promise<ToposPluginMigrationModule>;
  loadExpertPackageMigration?(entry: string): Promise<PluginExpertPackageMigrationContribution>;
}

export interface BundledExecutablePluginCandidate extends ExecutablePluginCandidate {
  readonly source: 'bundled';
}

export interface LocalExecutablePluginCandidate extends ExecutablePluginCandidate {
  readonly source: 'local';
}

export type PluginCandidate = BundledExecutablePluginCandidate | LocalExecutablePluginCandidate;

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
  /** 启动诊断出口：每个插件的载入与激活耗时各报一行。 */
  readonly onStartupTrace?: (line: string) => void;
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
  /*
   * 被调度器跳过（或没有调度结果）的插件，激活循环本应在依赖判定那一步就拦下；走到这里是运行时内部
   * 不变式被破坏，不是哪个依赖插件的问题，文案据实说明，不把原因归给依赖方。
   */
  throw new Error(
    '该插件未加载：插件运行时内部状态不一致，与它依赖的插件无关。请重新启动应用；仍出现时请向产品维护方反馈。',
  );
}

/** 单个插件载入与激活的计时；没有诊断出口时只是几次空操作。 */
function activationClock(pluginId: string, trace: ((line: string) => void) | undefined) {
  const startedAt = performance.now();
  const sinceStart = (): number => Math.round(performance.now() - startedAt);
  let loadMs = 0;
  return {
    loaded<T>(module: T): T {
      loadMs = sinceStart();
      return module;
    },
    activated() {
      trace?.(
        `插件 ${pluginId}：载入 ${String(loadMs)}ms，激活 ${String(sinceStart() - loadMs)}ms`,
      );
    },
    failed() {
      trace?.(`插件 ${pluginId}：载入或激活失败，耗时 ${String(sinceStart())}ms`);
    },
  };
}

function sinkOf(options: PluginPipelineOptions) {
  return options.contributionSink === undefined
    ? {}
    : { contributionSink: options.contributionSink };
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
  const imports = schedulePluginImports(graph.ordered, candidatesById);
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
    const clock = activationClock(manifest.id, options.onStartupTrace);
    try {
      const module = clock.loaded(await importedModule(imports.get(manifest.id)));
      const activation = await activatePlugin({
        manifest,
        generation: 1,
        activate: module.activate.bind(module),
        ...sinkOf(options),
      });
      clock.activated();
      activations.push(activation);
      outcomes.set(
        manifest.id,
        active(
          activation,
          graph.degraded.filter((issue) => issue.pluginId === manifest.id),
        ),
      );
    } catch (error) {
      clock.failed();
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
