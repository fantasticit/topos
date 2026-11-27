import type { BoundModelAdapter, PluginResolvedModelBinding } from './model-binding-access.js';

/** 控制贡献只能调用本贡献认领且由自身清单声明的模型槽。 */
export interface PluginModelCallAccess {
  invoke<Request, Result>(
    key: string,
    adapter: BoundModelAdapter<Request, Result>,
    request: Request,
    signal?: AbortSignal,
  ): Promise<Result>;
}

export function createOwnedModelCalls(
  keys: readonly string[],
  resolve: (key: string) => Promise<PluginResolvedModelBinding | undefined>,
  lifecycleSignal?: AbortSignal,
): PluginModelCallAccess {
  const owned = new Set(keys);
  return Object.freeze({
    async invoke<Request, Result>(
      key: string,
      adapter: BoundModelAdapter<Request, Result>,
      request: Request,
      signal?: AbortSignal,
    ): Promise<Result> {
      const signals = [signal, lifecycleSignal].filter(
        (one): one is AbortSignal => one !== undefined,
      );
      signal = signals.length === 0 ? undefined : AbortSignal.any(signals);
      signal?.throwIfAborted();
      if (!owned.has(key)) {
        throw new Error('MODEL_SLOT_NOT_OWNED');
      }
      const binding = await resolve(key);
      signal?.throwIfAborted();
      if (binding === undefined) {
        throw new Error('MODEL_BINDING_UNAVAILABLE');
      }
      const result = await adapter(binding, request, signal);
      signal?.throwIfAborted();
      return result;
    },
  });
}
