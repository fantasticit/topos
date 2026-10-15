import type {
  PluginDataScopeKind,
  PluginLifecycleContribution,
  PluginScopeContext,
  PluginScopeResource,
} from '@topos/plugin-node-api';

export function lifecycleContributionOf(
  value: unknown,
  pluginId: string,
): PluginLifecycleContribution {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`插件 ${pluginId} 的生命周期贡献无效。`);
  }
  return value as PluginLifecycleContribution;
}

type ScopeHook = (
  context: PluginScopeContext<PluginDataScopeKind>,
) => PluginScopeResource | Promise<PluginScopeResource>;

export function scopeHookOf(
  contribution: PluginLifecycleContribution,
  kind: PluginDataScopeKind,
): ScopeHook | undefined {
  if (kind === 'user') {
    return contribution.openUser as ScopeHook | undefined;
  }
  if (kind === 'workspace') {
    return contribution.openWorkspace as ScopeHook | undefined;
  }
  if (kind === 'session') {
    return contribution.openSession as ScopeHook | undefined;
  }
  return contribution.openRun as ScopeHook | undefined;
}
