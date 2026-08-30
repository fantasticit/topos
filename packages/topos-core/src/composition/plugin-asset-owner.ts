import type { SummonRef } from '../protocol/summon.js';
import type { PluginCapability } from './plugin-contributions.js';

function reject(code: string, message: string): never {
  throw Object.assign(new Error(message), { code, rpcCode: -32000 });
}

/** 只读声明式归属；不会为诊断禁用能力而执行插件服务。 */
export function resolvePluginAssetOwner(
  selection: SummonRef,
  capabilities: readonly { readonly pluginId: string; readonly contribution: PluginCapability }[],
  enabled: ReadonlySet<string>,
): SummonRef {
  const candidates = capabilities.filter(
    (one) =>
      one.contribution.assetKinds?.includes(selection.kind) &&
      (selection.provider === undefined || one.pluginId === selection.provider),
  );
  const owners = [...new Set(candidates.map((one) => one.pluginId))].sort();
  if (owners.length === 0) {
    reject(
      'ASSET_PROVIDER_MISSING',
      '当前会话选择的能力提供方已不可用。请恢复对应插件，或清除当前选择后重试。',
    );
  }
  if (owners.length !== 1) {
    reject(
      'ASSET_PROVIDER_CONFLICT',
      '多个插件声明了当前会话选择的归属。请停用重复的提供方后重试。',
    );
  }
  if (candidates.some((one) => !enabled.has(one.contribution.id))) {
    reject(
      'ASSET_PROVIDER_DISABLED',
      '当前会话选择的能力已停用。请启用对应插件，或清除当前选择后重试。',
    );
  }
  return { ...selection, provider: owners[0]! };
}
