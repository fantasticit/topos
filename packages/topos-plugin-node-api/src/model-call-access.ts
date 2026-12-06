import type { BoundModelAdapter, PluginResolvedModelBinding } from './model-binding-access.js';

/** 宿主替槽挑出的模型：凭据只经 `invokeSelected` 交给协议回调，不出这一层。 */
export interface SelectedModelBinding {
  readonly binding: PluginResolvedModelBinding;
  readonly sourceName: string;
}

/** 控制贡献只能调用本贡献认领且由自身清单声明的模型槽。 */
export interface PluginModelCallAccess {
  invoke<Request, Result>(
    key: string,
    adapter: BoundModelAdapter<Request, Result>,
    request: Request,
    signal?: AbortSignal,
  ): Promise<Result>;
  /**
   * 槽没有显式绑定时由宿主按槽要求挑一个模型（显式绑定仍优先）。只回来源展示名，不含凭据；
   * 没有满足要求的来源即 `undefined`。宿主不支持自动挑选时缺席。
   */
  selectSource?(key: string): Promise<{ readonly sourceName: string } | undefined>;
  /** 与 `selectSource` 同一套挑选规则发起调用；挑不出时拒绝 `MODEL_BINDING_UNAVAILABLE`。 */
  invokeSelected?<Request, Result>(
    key: string,
    adapter: BoundModelAdapter<Request, Result>,
    request: Request,
    signal?: AbortSignal,
  ): Promise<Result>;
}

function combined(signal: AbortSignal | undefined, lifecycleSignal: AbortSignal | undefined) {
  const signals = [signal, lifecycleSignal].filter((one): one is AbortSignal => one !== undefined);
  return signals.length === 0 ? undefined : AbortSignal.any(signals);
}

export function createOwnedModelCalls(
  keys: readonly string[],
  resolve: (key: string) => Promise<PluginResolvedModelBinding | undefined>,
  lifecycleSignal?: AbortSignal,
  select?: (key: string) => Promise<SelectedModelBinding | undefined>,
): PluginModelCallAccess {
  const owned = new Set(keys);
  const call = async <Request, Result>(
    key: string,
    find: (key: string) => Promise<PluginResolvedModelBinding | undefined>,
    adapter: BoundModelAdapter<Request, Result>,
    request: Request,
    outer?: AbortSignal,
  ): Promise<Result> => {
    const signal = combined(outer, lifecycleSignal);
    signal?.throwIfAborted();
    if (!owned.has(key)) {
      throw new Error('MODEL_SLOT_NOT_OWNED');
    }
    const binding = await find(key);
    signal?.throwIfAborted();
    if (binding === undefined) {
      throw new Error('MODEL_BINDING_UNAVAILABLE');
    }
    const result = await adapter(binding, request, signal);
    signal?.throwIfAborted();
    return result;
  };
  if (select === undefined) {
    return Object.freeze({
      invoke: <Request, Result>(
        key: string,
        adapter: BoundModelAdapter<Request, Result>,
        request: Request,
        signal?: AbortSignal,
      ) => call(key, resolve, adapter, request, signal),
    });
  }
  const selected = async (key: string) => (await select(key))?.binding;
  return Object.freeze({
    invoke: <Request, Result>(
      key: string,
      adapter: BoundModelAdapter<Request, Result>,
      request: Request,
      signal?: AbortSignal,
    ) => call(key, resolve, adapter, request, signal),
    async selectSource(key: string) {
      if (!owned.has(key)) {
        throw new Error('MODEL_SLOT_NOT_OWNED');
      }
      const choice = await select(key);
      return choice === undefined ? undefined : { sourceName: choice.sourceName };
    },
    invokeSelected: <Request, Result>(
      key: string,
      adapter: BoundModelAdapter<Request, Result>,
      request: Request,
      signal?: AbortSignal,
    ) => call(key, selected, adapter, request, signal),
  });
}
