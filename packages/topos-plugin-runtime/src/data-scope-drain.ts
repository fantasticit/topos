import type { PluginDataScopeKind, PluginIdentity } from '@topos/plugin-node-api';

interface PluginDrainScope {
  readonly kind: PluginDataScopeKind;
  invalidatePlugin(plugin: PluginIdentity):
    | {
        quiesce(): Promise<void>;
        close(): Promise<void>;
      }
    | undefined;
}

const FORWARD_SCOPE_ORDER = ['user', 'workspace', 'session', 'run'] as const;
const REVERSE_SCOPE_ORDER = ['run', 'session', 'workspace', 'user'] as const;

export async function drainPluginScopes(
  scopes: readonly PluginDrainScope[],
  plugin: PluginIdentity,
): Promise<void> {
  // 第一阶段只失效句柄，绝不启动 disposer。
  const tasks = scopes.flatMap((scope) => {
    const resource = scope.invalidatePlugin(plugin);
    return resource === undefined ? [] : [{ kind: scope.kind, resource }];
  });
  const errors: unknown[] = [];
  for (const kind of FORWARD_SCOPE_ORDER) {
    const settled = await Promise.allSettled(
      tasks.filter((task) => task.kind === kind).map((task) => task.resource.quiesce()),
    );
    errors.push(
      ...settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : [])),
    );
  }
  for (const kind of REVERSE_SCOPE_ORDER) {
    const settled = await Promise.allSettled(
      tasks.filter((task) => task.kind === kind).map((task) => task.resource.close()),
    );
    errors.push(
      ...settled.flatMap((result) => (result.status === 'rejected' ? [result.reason] : [])),
    );
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `插件 ${plugin.id} 的数据作用域释放失败。`);
  }
}
