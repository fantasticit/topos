import type { KernelPluginRegistry, KernelPluginRegistryOptions } from './kernel-plugins.js';
import type { Disposer } from '../registry/disposer.js';
import type { Projection } from '../session/model-visible.js';
import { registerExtensionReplayPayload } from '../extension/replay-payload.js';
import { retainBuiltinReplayPayload } from './kernel-plugin-replay-payload.js';
import { retainBuiltinEffect } from './kernel-plugin-builtin-effects.js';
import type { RunInterceptor } from './interceptors.js';
import {
  registerPluginModelVisibleEvent,
  registerPluginRunInterceptor,
} from './kernel-plugin-contrib.js';

export function globalPluginFace(
  pluginId: string,
  options: KernelPluginRegistryOptions,
  remember: (owner: string, off: Disposer) => void,
  activation?: { readonly provenance?: 'builtin' },
): Pick<
  KernelPluginRegistry,
  'addExtensionReplayPayload' | 'addModelVisibleEvent' | 'addRunInterceptor'
> {
  return {
    addExtensionReplayPayload(eventType, projector): void {
      remember(
        pluginId,
        activation?.provenance === 'builtin'
          ? retainBuiltinReplayPayload(pluginId, eventType, projector)
          : registerExtensionReplayPayload(eventType, projector),
      );
    },
    addModelVisibleEvent<E>(type: string, project: (event: E) => Projection): void {
      const install = () =>
        registerPluginModelVisibleEvent<E>(pluginId, type, project, {
          ...(options.onFabricated === undefined ? {} : { onFabricated: options.onFabricated }),
        });
      remember(
        pluginId,
        activation?.provenance === 'builtin'
          ? retainBuiltinEffect(pluginId, `event:${type}`, [project], install)
          : install(),
      );
    },
    addRunInterceptor(interceptor: RunInterceptor): void {
      remember(
        pluginId,
        activation?.provenance === 'builtin'
          ? retainBuiltinEffect(
              pluginId,
              `interceptor:${interceptor.id}`,
              [interceptor.phase ?? 'extension', interceptor.order, interceptor.attach],
              () => registerPluginRunInterceptor(pluginId, interceptor),
            )
          : registerPluginRunInterceptor(pluginId, interceptor),
      );
    },
  };
}
