import type {
  PluginSessionPolicy,
  PluginSessionPolicyContext,
  PluginSessionPolicyContribution,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';

function contributionOf(value: unknown): PluginSessionPolicyContribution | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const contribution = value as Partial<PluginSessionPolicyContribution>;
  return typeof contribution.resolve === 'function'
    ? (contribution as PluginSessionPolicyContribution)
    : undefined;
}

/** 至多一个插件可认领一条会话的提交策略；没有认领者时保持调用方请求。 */
export async function materializePluginSessionPolicy(
  registry: PluginContributionRegistry | undefined,
  context: PluginSessionPolicyContext,
  enabledPluginIds?: ReadonlySet<string>,
): Promise<PluginSessionPolicy> {
  let resolved: { readonly owner: string; readonly policy: PluginSessionPolicy } | undefined;
  for (const record of registry?.list('session-policy') ?? []) {
    if (enabledPluginIds !== undefined && !enabledPluginIds.has(record.plugin.id)) {
      continue;
    }
    const contribution = contributionOf(record.value);
    const policy = contribution === undefined ? undefined : await contribution.resolve(context);
    if (policy === undefined) {
      continue;
    }
    if (resolved !== undefined) {
      throw new Error(
        `DUPLICATE_SESSION_POLICY：会话 ${context.session.sessionId} 同时由 ${resolved.owner} 与 ${record.plugin.id} 认领`,
      );
    }
    resolved = { owner: record.plugin.id, policy };
  }
  return resolved?.policy ?? context.requested;
}
