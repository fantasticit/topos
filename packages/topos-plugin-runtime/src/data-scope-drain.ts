import type { PluginDataScopeKind, PluginIdentity } from '@topos/plugin-node-api';

interface PluginDrainScope {
  readonly kind: PluginDataScopeKind;
  invalidatePlugin(plugin: PluginIdentity): (() => Promise<void>) | undefined;
}

const REVERSE_SCOPE_ORDER = ['run', 'session', 'workspace', 'user'] as const;

export async function drainPluginScopes(
  scopes: readonly PluginDrainScope[],
  plugin: PluginIdentity,
): Promise<void> {
  // 第一阶段只失效句柄，绝不启动 disposer。
  const tasks = scopes.flatMap((scope) => {
    const close = scope.invalidatePlugin(plugin);
    return close === undefined ? [] : [{ kind: scope.kind, close }];
  });
  const errors: unknown[] = [];
  for (const kind of REVERSE_SCOPE_ORDER) {
    const settled = await Promise.allSettled(
      tasks.filter((task) => task.kind === kind).map((task) => task.close()),
    );
    errors.push(
      ...settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : [])),
    );
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `插件 ${plugin.id} 的数据作用域释放失败。`);
  }
}
