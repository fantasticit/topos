import type { PluginSessionPresentation } from '@topos/plugin-contract';
import type {
  PluginSessionProjectionContext,
  PluginSessionProjectionContribution,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

function contributionOf(value: unknown): PluginSessionProjectionContribution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const contribution = value as Partial<PluginSessionProjectionContribution>;
  return typeof contribution.project === 'function'
    ? (contribution as PluginSessionProjectionContribution)
    : undefined;
}

/** 会话展示字段按所有权合并；同一字段的多个提供方必须显式消解，不能靠顺序覆盖。 */
export async function materializePluginSessionPresentation(
  registry: PluginContributionRegistry | undefined,
  context: PluginSessionProjectionContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<PluginSessionPresentation | undefined> {
  const result: Record<string, string | boolean> = {};
  const owners = new Map<string, string>();
  for (const record of registry?.list('session-projection') ?? []) {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      continue;
    }
    const contribution = contributionOf(record.value);
    if (contribution === undefined) {
      continue;
    }
    const projection = await contribution.project(context);
    for (const [field, value] of Object.entries(projection ?? {})) {
      if (value === undefined) {
        continue;
      }
      const owner = owners.get(field);
      if (owner !== undefined) {
        throw new Error(
          `DUPLICATE_SESSION_PROJECTION：${field} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      owners.set(field, record.plugin.id);
      result[field] = value;
    }
  }
  return Object.keys(result).length === 0
    ? undefined
    : Object.freeze(result as unknown as PluginSessionPresentation);
}
