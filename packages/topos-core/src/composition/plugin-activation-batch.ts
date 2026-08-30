import {
  activateKernelPluginDefinition,
  type KernelPluginRegistrar,
  type KernelPluginRegistry,
} from './kernel-plugins.js';
import type { KernelPluginDefinition } from './plugin-contributions.js';

export interface PluginActivationFailure {
  readonly pluginId: string;
  readonly phase: 'activation' | 'dependency';
  readonly error: unknown;
}

/** 一份模块一个事务；失败仅隔离自己与传递依赖者，后面的无依赖模块继续激活。 */
export async function activateKernelPluginDefinitions(
  registrar: KernelPluginRegistrar,
  definitions: readonly KernelPluginDefinition<KernelPluginRegistry>[],
  options: {
    readonly provenance?: 'builtin';
    readonly onFailure?: (failure: PluginActivationFailure) => void;
  } = {},
): Promise<readonly string[]> {
  const active = new Set<string>();
  const unavailable = new Set<string>();
  for (const definition of definitions) {
    try {
      await activateKernelPluginDefinition(registrar, definition, options);
      active.add(definition.manifest.id);
    } catch (error) {
      for (const id of definition.manifest.registers.capabilities ?? []) {
        unavailable.add(id);
      }
      options.onFailure?.({ pluginId: definition.manifest.id, phase: 'activation', error });
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const owned of registrar.capabilities) {
      if (
        !active.has(owned.pluginId) ||
        !owned.contribution.requires.some((id) => unavailable.has(id))
      ) {
        continue;
      }
      for (const capability of registrar.capabilities.filter(
        (one) => one.pluginId === owned.pluginId,
      )) {
        unavailable.add(capability.contribution.id);
      }
      registrar.disposePlugin(owned.pluginId);
      active.delete(owned.pluginId);
      options.onFailure?.({
        pluginId: owned.pluginId,
        phase: 'dependency',
        error: new Error('所需插件未能激活。'),
      });
      changed = true;
    }
  }
  return Object.freeze([...active]);
}
