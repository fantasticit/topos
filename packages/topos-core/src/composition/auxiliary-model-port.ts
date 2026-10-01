/**
 * 辅助模型绑定到统一 `model.transport` 接缝的适配器。
 *
 * 本模块只做三件事：解析绑定、让组合根提供具体传输、把传输能力收窄成插件端口。
 * 它不实现网络、端点协议或鉴权；因此限流、代理、脱敏与提供方差异仍只有传输层
 * 一个真相。具体传输必须由 CLI / Host 两个组合根创建。
 */
import type { ModelTransport } from '../model/types.js';

import { boundModelProfile } from './model-profiles.js';
import type { ModelProfile, ModelProfileDoc, ResolvedModelProfile } from './model-profiles.js';

export interface AuxiliaryModelPortOptions {
  readonly signal?: AbortSignal | undefined;
}

/** 组合根按绑定档案具体化现有 `model.transport` 接缝。 */
export type AuxiliaryModelTransportFactory = (
  profile: ResolvedModelProfile,
  apiKey: string,
) => ModelTransport;

export interface EmbeddingCallPort {
  readonly id: string;
  embed(texts: readonly string[], signal?: AbortSignal): Promise<readonly (readonly number[])[]>;
}

function requestSignal(
  configured: AbortSignal | undefined,
  invocation: AbortSignal | undefined,
): AbortSignal | undefined {
  if (configured === undefined || configured === invocation) {
    return invocation;
  }
  if (invocation === undefined) {
    return configured;
  }
  return AbortSignal.any([configured, invocation]);
}

function contextOf(signal: AbortSignal | undefined) {
  return { attempt: 1, ...(signal === undefined ? {} : { signal }) };
}

export function embeddingProviderFor(
  doc: ModelProfileDoc,
  key: string,
  transportFor: AuxiliaryModelTransportFactory,
  options: AuxiliaryModelPortOptions = {},
): EmbeddingCallPort | undefined {
  const bound = boundModelProfile(doc, key);
  if (bound === undefined) {
    return undefined;
  }
  const transport = transportFor(bound.profile, bound.apiKey);
  return transport.embed === undefined
    ? undefined
    : createEmbeddingProvider(bound.profile, transport as ModelTransportWithEmbedding, options);
}

type ModelTransportWithEmbedding = ModelTransport & Required<Pick<ModelTransport, 'embed'>>;

export function createEmbeddingProvider(
  profile: ModelProfile,
  transport: ModelTransportWithEmbedding,
  options: AuxiliaryModelPortOptions = {},
): EmbeddingCallPort {
  const rawDimensions =
    profile.defaults.purpose === 'embedding' ? profile.defaults.dimensions : undefined;
  const dimensions = typeof rawDimensions === 'number' ? rawDimensions : undefined;
  return {
    id: `${transport.id}\u0000${profile.id}\u0000${profile.remoteModelId}\u0000${dimensions ?? 'default'}`,
    async embed(texts, signal): Promise<readonly (readonly number[])[]> {
      const embeddings = await transport.embed(
        {
          model: profile.remoteModelId,
          input: texts,
          ...(dimensions === undefined ? {} : { dimensions }),
        },
        contextOf(requestSignal(options.signal, signal)),
      );
      if (embeddings.length !== texts.length) {
        throw new TypeError(
          `向量端点返回 ${String(embeddings.length)} 个向量，但请求包含 ${String(texts.length)} 段文本。`,
        );
      }
      return embeddings;
    },
  };
}

export function promptCompletionFor(
  doc: ModelProfileDoc,
  key: string,
  transportFor: AuxiliaryModelTransportFactory,
  options: AuxiliaryModelPortOptions = {},
): ((prompt: string, signal?: AbortSignal) => Promise<string>) | undefined {
  const bound = boundModelProfile(doc, key);
  if (bound === undefined) {
    return undefined;
  }
  const transport = transportFor(bound.profile, bound.apiKey);
  return transport.completePrompt === undefined
    ? undefined
    : createPromptCompletion(bound.profile, transport as ModelTransportWithPrompt, options);
}

type ModelTransportWithPrompt = ModelTransport & Required<Pick<ModelTransport, 'completePrompt'>>;

export function createPromptCompletion(
  profile: ModelProfile,
  transport: ModelTransportWithPrompt,
  options: AuxiliaryModelPortOptions = {},
): (prompt: string, signal?: AbortSignal) => Promise<string> {
  return async (prompt, signal): Promise<string> => {
    const content = await transport.completePrompt(
      { model: profile.remoteModelId, prompt, temperature: 0 },
      contextOf(requestSignal(options.signal, signal)),
    );
    if (content.trim() === '') {
      throw new TypeError('文本补全端点没有返回正文。');
    }
    return content;
  };
}
