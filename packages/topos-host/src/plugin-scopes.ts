import {
  createKernelPluginScopeManager,
  type PluginScopeContext,
  type PluginScopeManager,
  type KernelPluginRegistrar,
} from '@topos/core';
import type { ToposHost } from './host.js';
import { hostPluginRuntimeFor } from './plugin-runtime.js';
import { kernelPluginRuntimeRegistrarOf, isolateKernelPluginFailure } from './kernel-plugins.js';

const MANAGERS = new WeakMap<ToposHost, Promise<PluginScopeManager>>();
const ACTIVE_MANAGERS = new WeakMap<ToposHost, PluginScopeManager>();

export async function releaseHostPluginContributions(
  host: ToposHost,
  owners: readonly string[],
): Promise<void> {
  const runtime = hostPluginRuntimeFor(host);
  runtime?.blockPlugins(owners);
  const errors: unknown[] = [];
  try {
    await revokeHostPluginScopes(host, owners);
  } catch (error) {
    errors.push(error);
  }
  try {
    await runtime?.revokePlugins(owners);
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) {
    throw new AggregateError(errors, '插件撤销时部分资源释放失败。');
  }
}

export function hostPluginResourceOwners(
  host: ToposHost,
  owner: string,
  capabilities: KernelPluginRegistrar['capabilities'] = [],
): readonly string[] {
  const pending = new Set([owner]);
  const unavailable = new Set<string>();
  for (const current of pending) {
    ACTIVE_MANAGERS.get(host)
      ?.affectedOwners(current)
      .forEach((one) => pending.add(one));
    for (const entry of capabilities.filter((one) => one.pluginId === current)) {
      unavailable.add(entry.contribution.id);
    }
    for (const entry of capabilities) {
      if (entry.contribution.requires.some((id) => unavailable.has(id))) {
        pending.add(entry.pluginId);
      }
    }
  }
  return [...pending];
}

/** 不等待 open() Promise：工厂失败回调本身就在该 Promise 内，等待它会自锁。 */
export async function revokeHostPluginScopes(
  host: ToposHost,
  owners: readonly string[],
): Promise<void> {
  const manager = ACTIVE_MANAGERS.get(host);
  if (!manager) {
    return;
  }
  const results = await Promise.allSettled(owners.map((owner) => manager.revokePlugin(owner)));
  const errors = results.filter((one) => one.status === 'rejected').map((one) => one.reason);
  if (errors.length) {
    throw new AggregateError(errors, '插件作用域撤销失败。');
  }
}

export function hostPluginScopeManager(host: ToposHost): Promise<PluginScopeManager> {
  const existing = MANAGERS.get(host);
  if (existing) {
    return existing;
  }
  const pending = kernelPluginRuntimeRegistrarOf(host).then((registrar) =>
    createKernelPluginScopeManager(registrar, {
      onFailure: ({ pluginId, error }) => isolateKernelPluginFailure(host, pluginId, error),
    }),
  );
  void pending.then(
    (manager) => {
      ACTIVE_MANAGERS.set(host, manager);
    },
    () => undefined,
  );
  MANAGERS.set(host, pending);
  return pending;
}

export async function openHostPluginScope(host: ToposHost, context: PluginScopeContext) {
  return (await hostPluginScopeManager(host)).open(context);
}

export async function releaseHostPluginScopes(
  host: ToposHost,
  contexts: readonly PluginScopeContext[],
): Promise<void> {
  const pending = MANAGERS.get(host);
  if (!pending) {
    return;
  }
  const manager = await pending;
  const errors: unknown[] = [];
  for (const context of contexts) {
    try {
      await manager.release(context);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, '插件作用域释放失败。');
  }
}

export async function disposeHostPluginScopes(host: ToposHost): Promise<void> {
  const pending = MANAGERS.get(host);
  if (!pending) {
    return;
  }
  MANAGERS.delete(host);
  ACTIVE_MANAGERS.delete(host);
  await (await pending).dispose();
}

export function interruptHostPluginScope(
  host: ToposHost,
  context: PluginScopeContext,
  reason: string,
): void {
  ACTIVE_MANAGERS.get(host)?.interrupt(context, reason);
}
