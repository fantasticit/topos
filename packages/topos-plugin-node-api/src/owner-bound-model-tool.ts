import type { ToolExtension } from '@topos/core';

import type { PluginResolvedModelBinding } from './model-binding-access.js';

export const OWNER_BOUND_MODEL_TOOL_API = 'topos.owner-bound-model-tool.v1';

export interface OwnerBoundModelToolExtensionContribution {
  readonly api: typeof OWNER_BOUND_MODEL_TOOL_API;
  readonly slot: string;
  readonly create: (binding: PluginResolvedModelBinding | undefined) => ToolExtension;
}

/** 插件只声明自己拥有的槽；平台解析后只把这一格的值交回工厂。 */
export function ownerBoundModelToolExtensionContribution(
  slot: string,
  create: OwnerBoundModelToolExtensionContribution['create'],
): OwnerBoundModelToolExtensionContribution {
  return Object.freeze({ api: OWNER_BOUND_MODEL_TOOL_API, slot, create });
}
