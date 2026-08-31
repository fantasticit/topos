import type { Disposer } from '../registry/disposer.js';
import type { PluginId } from '../plugin/types.js';
import type { KernelPluginRegistrar } from './kernel-plugins.js';

function dropContribution<T extends { readonly pluginId: PluginId }>(
  values: T[],
  pluginId: PluginId,
): void {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (values[index]?.pluginId === pluginId) {
      values.splice(index, 1);
    }
  }
}

/**
 * 造一份注册面。
 *
 * **一个插件都没装时它是空数组而不是 `undefined`**：调用方要能无条件把它展开进
 * `toolExtensions`，一个需要判空的收集面迟早会在某个宿主上被判漏。
 */
function registeredOwnersOf(registrar: KernelPluginRegistrar): readonly string[] {
  return [
    ...registrar.toolExtensions,
    ...registrar.expertSources,
    ...registrar.promptDirectories,
    ...registrar.commands,
    ...registrar.capabilities,
    ...registrar.controlMethods,
    ...registrar.cliCommands,
    ...registrar.processLifecycles,
    ...registrar.diagnostics,
    ...registrar.eventPresentations,
    ...registrar.scopedServices,
    ...registrar.runtimeContexts,
  ].map((owned) => owned.pluginId);
}

export function registryDisposal(
  disposers: Map<PluginId, Disposer[]>,
  collections: readonly { pluginId: PluginId }[][],
  vertical: Pick<KernelPluginRegistrar, 'disposePlugin'>,
): Pick<KernelPluginRegistrar, 'dispose' | 'disposePlugin' | 'hasPlugin'> {
  return {
    hasPlugin(this: KernelPluginRegistrar, pluginId: PluginId): boolean {
      return disposers.has(pluginId) || registeredOwnersOf(this).includes(pluginId);
    },
    dispose(this: KernelPluginRegistrar): void {
      for (const owner of new Set([...disposers.keys(), ...registeredOwnersOf(this)])) {
        this.disposePlugin(owner);
      }
    },
    disposePlugin(pluginId: PluginId): void {
      const own = disposers.get(pluginId) ?? [];
      disposers.delete(pluginId);
      for (const off of own) {
        off();
      }
      for (const collection of collections) {
        dropContribution(collection, pluginId);
      }
      vertical.disposePlugin(pluginId);
    },
  };
}
