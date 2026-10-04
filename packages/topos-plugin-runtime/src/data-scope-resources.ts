import type { PluginIdentity, PluginScopeResource } from '@topos/plugin-node-api';

import { PluginActivationRollbackError } from './activation-failure.js';

export interface ManagedScopeResource {
  readonly plugin: PluginIdentity;
  quiesce(): Promise<void>;
  close(): Promise<void>;
}

export function manageScopeResource(
  plugin: PluginIdentity,
  resource: PluginScopeResource,
): ManagedScopeResource {
  let quiescing: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  return Object.freeze({
    plugin,
    quiesce() {
      quiescing ??= Promise.resolve().then(() => resource.quiesce?.());
      return quiescing;
    },
    close() {
      closing ??= Promise.resolve().then(() => resource.close());
      return closing;
    },
  });
}

async function settleResources(
  resources: readonly ManagedScopeResource[],
  operation: (resource: ManagedScopeResource) => Promise<void>,
  failure: string,
): Promise<void> {
  const errors: unknown[] = [];
  for (const resource of [...resources].reverse()) {
    try {
      await operation(resource);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `${failure}：${String(errors.length)} 项。`);
  }
}

export function quiesceScopeResources(resources: readonly ManagedScopeResource[]): Promise<void> {
  return settleResources(resources, (resource) => resource.quiesce(), '插件数据作用域静默失败');
}

export function closeScopeResources(resources: readonly ManagedScopeResource[]): Promise<void> {
  return settleResources(resources, (resource) => resource.close(), '插件数据作用域释放失败');
}

function appendCleanupFailures(failures: unknown[], error: unknown): void {
  if (error instanceof AggregateError) {
    failures.push(...error.errors);
    return;
  }
  failures.push(error);
}

export async function rollbackScopeResources(
  resources: readonly ManagedScopeResource[],
  cause: unknown,
): Promise<never> {
  const failures: unknown[] = [cause];
  try {
    await quiesceScopeResources(resources);
  } catch (error) {
    appendCleanupFailures(failures, error);
  }
  try {
    await closeScopeResources(resources);
  } catch (error) {
    appendCleanupFailures(failures, error);
  }
  if (failures.length === 1) {
    throw cause;
  }
  throw new PluginActivationRollbackError(
    failures,
    '插件数据作用域打开失败，且回滚未能完整收场。',
    cause,
  );
}
