import {
  type AuxiliaryModelPortOptions,
  type AuxiliaryModelTransportFactory,
  boundModelProfile,
  type EmbeddingCallPort,
  embeddingProviderFor,
  type ModelProfileDoc,
  promptCompletionFor,
  type ResolvedModelProfile,
} from '@topos/core';

/**
 * 共享 `AgentConfig.extensions` 里唯一与模型绑定有关的平台资源键：只回答「这个槽本轮有没有绑定」。
 *
 * 这个口袋所有同进程插件都读得到，因此它**不是**权限边界，里面不许有任何凭据。
 * 明文绑定只经 owner-bound 贡献（`ownerBoundModelToolExtensionContribution` /
 * run contribution 的 `auxiliaryModelSlots`）交给在 manifest 里声明了该槽的那一个 owner。
 *
 * 换键而不是在旧键上换形状：仍按旧键 `topos.platform.model-bindings` 读 `resolve` 的
 * 读者拿到的是 `undefined`，即 fail-closed。
 */
export const PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY = 'topos.platform.model-binding-status';

export interface PluginResolvedModelBinding {
  readonly profile: ResolvedModelProfile;
  readonly apiKey: string;
}

/**
 * 组合根内部的明文绑定解析面：`resolve` 会交出 apiKey。
 *
 * **只许交给 owner-bound 物化器**（它按 manifest 声明把某个槽的绑定交给唯一的 owner），
 * 绝不许放进任何插件共享的配置口袋。
 */
export interface PluginModelBindingAccess {
  resolve(key: string): PluginResolvedModelBinding | undefined;
}

/** 共享配置口袋里的绑定状态面：只有布尔，没有档案、端点或密钥。 */
export interface PluginModelBindingStatus {
  isBound(key: string): boolean;
}

/** 插件拥有协议适配器；平台只按槽归属交付绑定。 */
export type BoundModelAdapter<Request, Result> = (
  binding: PluginResolvedModelBinding,
  request: Request,
  signal?: AbortSignal,
) => Promise<Result>;

export type BoundModelCall<Request, Result> = (
  request: Request,
  signal?: AbortSignal,
) => Promise<Result>;

/** 仅组合根持有；通用协议回调只交给认领该槽的 owner。 */
export interface AuxiliaryModelBindingAccess {
  bind<Request, Result>(
    key: string,
    adapter: BoundModelAdapter<Request, Result>,
  ): BoundModelCall<Request, Result> | undefined;
  embedding(key: string, options?: AuxiliaryModelPortOptions): EmbeddingCallPort | undefined;
  completePrompt(
    key: string,
    options?: AuxiliaryModelPortOptions,
  ): ((prompt: string, signal?: AbortSignal) => Promise<string>) | undefined;
}

function modelBindingResolver(
  doc: ModelProfileDoc,
  allowedKeys: ReadonlySet<string>,
): (key: string) => PluginResolvedModelBinding | undefined {
  const allowed = new Set(allowedKeys);
  return (key) => (allowed.has(key) ? boundModelProfile(doc, key) : undefined);
}

/** 组合根内部解析面；allowlist 在构造时快照。只交给 owner-bound 物化器。 */
export function createPluginModelBindingAccess(
  doc: ModelProfileDoc,
  allowedKeys: ReadonlySet<string>,
): PluginModelBindingAccess {
  const resolve = modelBindingResolver(doc, allowedKeys);
  return Object.freeze({ resolve });
}

/**
 * 可放进共享口袋的状态面：返回值只有 `true` / `false`。
 *
 * 组合根传入的 allowlist 应当只含 owner-bound 槽——owner 没登记认领贡献的槽一律答「未绑定」，
 * 与它的工具此刻确实不在一致（fail-closed），而不是把它当成某种兼容槽放行。
 */
export function createPluginModelBindingStatus(
  doc: ModelProfileDoc,
  allowedKeys: ReadonlySet<string>,
): PluginModelBindingStatus {
  const resolve = modelBindingResolver(doc, allowedKeys);
  return Object.freeze({ isBound: (key: string): boolean => resolve(key) !== undefined });
}

/** 一份模型文档只闭包一次；allowlist 在构造时快照且没有缺省放行路径。 */
export function createAuxiliaryModelBindingAccess(
  doc: ModelProfileDoc,
  transportFor: AuxiliaryModelTransportFactory,
  allowedKeys: ReadonlySet<string>,
): AuxiliaryModelBindingAccess {
  const resolve = modelBindingResolver(doc, allowedKeys);
  return Object.freeze({
    bind<Request, Result>(
      key: string,
      adapter: BoundModelAdapter<Request, Result>,
    ): BoundModelCall<Request, Result> | undefined {
      const binding = resolve(key);
      return binding === undefined
        ? undefined
        : (request, signal) => adapter(binding, request, signal);
    },
    embedding(key: string, options?: AuxiliaryModelPortOptions): EmbeddingCallPort | undefined {
      return resolve(key) === undefined
        ? undefined
        : embeddingProviderFor(doc, key, transportFor, options);
    },
    completePrompt(
      key: string,
      options?: AuxiliaryModelPortOptions,
    ): ((prompt: string, signal?: AbortSignal) => Promise<string>) | undefined {
      return resolve(key) === undefined
        ? undefined
        : promptCompletionFor(doc, key, transportFor, options);
    },
  });
}

/** 从共享口袋读取状态面；缺失或形状不符时明确降级为 `undefined`。 */
export function pluginModelBindingStatusOf(config: {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}): PluginModelBindingStatus | undefined {
  const candidate = config.extensions?.[PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY];
  return typeof candidate === 'object' &&
    candidate !== null &&
    typeof (candidate as Readonly<Record<string, unknown>>).isBound === 'function'
    ? (candidate as PluginModelBindingStatus)
    : undefined;
}

export interface PluginModelProfileAccess {
  /** 校验点名档案或当前默认档案可用于运行；不向插件泄露密钥。 */
  require(profileId?: string): Promise<void>;
  /** 查询当前活动模型槽是否有可解析且兼容的绑定；不返回模型凭据。 */
  isBound?(key: string): Promise<boolean>;
}
