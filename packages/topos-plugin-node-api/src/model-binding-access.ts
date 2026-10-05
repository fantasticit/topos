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
 * 同进程插件读取模型绑定与辅助模型端口的唯一平台资源键。
 *
 * 它不是某个插件的配置键：兼容期组合根每次运行注入一份仅含 `resolve`
 * 的 legacy facade。它尚未按 owner 隔离，不得向这个共享口袋暴露新的辅助模型调用面。
 */
export const PLUGIN_MODEL_BINDINGS_CONFIG_KEY = 'topos.platform.model-bindings';

export interface PluginResolvedModelBinding {
  readonly profile: ResolvedModelProfile;
  readonly apiKey: string;
}

/**
 * 兼容期的受信 Node 插件模型绑定读取面。
 *
 * `resolve` 仍会把 apiKey 交给调用者，且共享 AgentConfig 尚不是 per-owner 权限边界。
 * 它只供现有模型型插件兼容；新的辅助模型消费必须留在组合根的封装调用面。
 */
export interface PluginModelBindingAccess {
  resolve(key: string): PluginResolvedModelBinding | undefined;
}

/** 仅组合根持有的辅助模型调用面；两个方法把协议与凭据封装在 transport 后。 */
export interface AuxiliaryModelBindingAccess extends PluginModelBindingAccess {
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

/** legacy access 每次都新建 frozen facade，不会把组合根的新方法泄漏到 AgentConfig。 */
export function createPluginModelBindingAccess(
  doc: ModelProfileDoc,
  allowedKeys: ReadonlySet<string>,
): PluginModelBindingAccess {
  const resolve = modelBindingResolver(doc, allowedKeys);
  return Object.freeze({ resolve });
}

/** 一份模型文档只闭包一次；allowlist 在构造时快照且没有缺省放行路径。 */
export function createAuxiliaryModelBindingAccess(
  doc: ModelProfileDoc,
  transportFor: AuxiliaryModelTransportFactory,
  allowedKeys: ReadonlySet<string>,
): AuxiliaryModelBindingAccess {
  const resolve = modelBindingResolver(doc, allowedKeys);
  return Object.freeze({
    resolve,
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

export function pluginModelBindingAccessOf(config: {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
}): PluginModelBindingAccess | undefined {
  return config.extensions?.[PLUGIN_MODEL_BINDINGS_CONFIG_KEY] as
    PluginModelBindingAccess | undefined;
}
