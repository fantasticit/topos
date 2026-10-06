import {
  isBundledExecutablePluginCandidate,
  type BundledExecutablePluginCandidate,
  type PluginActivationOutcome,
  type PluginCandidate,
} from './candidate-pipeline.js';
import type {
  PluginPreActivationBlock,
  PluginRuntimeHostOptions,
} from './host-runtime-contract.js';
import {
  protocolCatalogOf,
  type PluginDiscoveryBlock,
  type PluginProtocolBlock,
} from './protocol-negotiation.js';

export function nativeCapabilityUnavailable(
  candidate: PluginCandidate,
): PluginActivationOutcome | undefined {
  const eligible = new Set(candidate.nativeCapabilities ?? []);
  const denied = candidate.manifest.runtime.nativeCapabilities?.find(
    (request) => !eligible.has(request.id),
  );
  return denied === undefined
    ? undefined
    : Object.freeze({
        pluginId: candidate.manifest.id,
        state: 'unavailable',
        code: 'PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE',
        reason: `部署来源未允许原生能力：${denied.id}。`,
        contributionKeys: Object.freeze([]),
      });
}

export function executableCompatibilityCandidatesOf(
  candidates: readonly PluginCandidate[],
  blocks: ReadonlyMap<string, PluginPreActivationBlock>,
): readonly BundledExecutablePluginCandidate[] {
  return candidates.filter(
    (candidate): candidate is BundledExecutablePluginCandidate =>
      isBundledExecutablePluginCandidate(candidate) &&
      nativeCapabilityUnavailable(candidate) === undefined &&
      blocks.get(candidate.manifest.id)?.state !== 'approval-required',
  );
}

export function builtInBlocksOf(
  candidates: readonly PluginCandidate[],
  protocolBlocks: ReadonlyMap<string, PluginProtocolBlock>,
): ReadonlyMap<string, PluginDiscoveryBlock> {
  const blocks = new Map<string, PluginDiscoveryBlock>(protocolBlocks);
  for (const candidate of candidates) {
    if (candidate.source === 'installed' && !blocks.has(candidate.manifest.id)) {
      blocks.set(candidate.manifest.id, {
        pluginId: candidate.manifest.id,
        state: 'approval-required',
        code: 'PLUGIN_APPROVAL_REQUIRED',
        reason: '用户安装的插件必须先批准当前内容摘要，才能执行任何入口。',
      });
      continue;
    }
    const block = nativeCapabilityUnavailable(candidate);
    if (block !== undefined && !blocks.has(candidate.manifest.id)) {
      blocks.set(candidate.manifest.id, {
        pluginId: candidate.manifest.id,
        state: 'unavailable',
        code: block.code ?? 'PLUGIN_NATIVE_CAPABILITY_UNAVAILABLE',
        reason: block.reason ?? '部署来源未允许插件请求的原生能力。',
      });
    }
  }
  return blocks;
}

export async function activationBlocksOf(
  candidates: readonly PluginCandidate[],
  protocolBlocks: ReadonlyMap<string, PluginProtocolBlock>,
  beforeActivation: PluginRuntimeHostOptions['beforeActivation'],
): Promise<ReadonlyMap<string, PluginPreActivationBlock>> {
  const builtIn = builtInBlocksOf(candidates, protocolBlocks);
  const external =
    beforeActivation === undefined
      ? []
      : await beforeActivation(protocolCatalogOf(candidates, builtIn));
  const blocks = new Map(external.map((block) => [block.pluginId, block]));
  for (const [pluginId, block] of builtIn) {
    blocks.set(pluginId, block);
  }
  return blocks;
}
