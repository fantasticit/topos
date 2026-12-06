/**
 * 按渠道的线上协议具体化一份传输层。
 *
 * 渠道档案只记「这个端点说哪种线上形状」（`ModelChannel.protocol`），组合根据它在这里挑
 * 对应的适配器。两种形状都不认识任何具体端点，地址与凭证都由调用方显式给出。
 * 把选择收在一处：各组合根各写一份 `protocol === …` 分支的话，新增一种形状时
 * 总有一处被漏掉，而漏掉的那一处会拿着 Anthropic 的端点去发 OpenAI 形状的请求。
 */
import {
  createAnthropicTransport,
  type AnthropicCredentialHeader,
} from '../model/anthropic/transport.js';
import { createOpenAITransport } from '../model/openai/transport.js';
import { classifyFailure } from '../model/retry.js';
import type { FailureCategory, ModelTransport } from '../model/types.js';
import type { UsageField } from '../model/usage.js';

/** 组合根包装传输层（换源、贴出处）时按同一张分级表归类失败，不另写一份判据。 */
export { classifyFailure };

/** 端点类渠道的线上协议。本机客户端不走端点，不在其列。 */
export const ENDPOINT_PROTOCOLS = ['openai-compatible', 'anthropic-messages'] as const;
export type EndpointProtocol = (typeof ENDPOINT_PROTOCOLS)[number];

export interface EndpointTransportOptions {
  /** 缺省 `openai-compatible`：旧档案没有这个字段时保持原行为。 */
  readonly protocol?: string | undefined;
  readonly id?: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly auth?: 'bearer' | 'none' | undefined;
  /** 只有 Anthropic Messages 形状读它；OpenAI 形状的凭证固定走 `Authorization: Bearer`。 */
  readonly credentialHeader?: AnthropicCredentialHeader | undefined;
  readonly fillUsage?: readonly UsageField[];
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export function isEndpointProtocol(value: unknown): value is EndpointProtocol {
  return (ENDPOINT_PROTOCOLS as readonly unknown[]).includes(value);
}

export function createEndpointTransport(options: EndpointTransportOptions): ModelTransport {
  const { protocol, credentialHeader, ...rest } = options;
  return protocol === 'anthropic-messages'
    ? createAnthropicTransport({ ...rest, credentialHeader })
    : createOpenAITransport(rest);
}

/** 一次最小生成探测的结论。`reached` 表示请求过了认证、端点确实在为这个模型生成。 */
export interface EndpointProbeResult {
  readonly reached: boolean;
  /** 只在探测失败时出现。 */
  readonly category?: FailureCategory;
  readonly code?: string;
}

/**
 * 这些失败仍说明请求过了认证、端点在生成：限流与过载只是此刻忙，
 * 返回体不合格是端点在 1 个词元的上限下没给出正文。
 */
const REACHED_CATEGORIES: ReadonlySet<FailureCategory> = new Set(['rate-limit', 'overloaded']);
const REACHED_CODES: ReadonlySet<string> = new Set(['MODEL_RESPONSE_INVALID']);

/**
 * 对端点发一次输出上限为 1 的真实生成，失败按传输层的失败类别归类。
 *
 * 读 `/models` 证明不了凭据能用：不少端点的目录是公开的，错的密钥照样读得到列表。
 * 只试一次，不走重试——探测要的是此刻的结论，不是把请求做成功。
 *
 * 不给模型时先读目录取第一个：目录读取本身就被拒（不少端点读目录也要鉴权）时，
 * 按同一张分级表直接下结论，不再发生成；目录为空则如实给「未通过、无类别」。
 */
export async function probeEndpointGeneration(
  options: EndpointTransportOptions,
  model?: string,
): Promise<EndpointProbeResult> {
  try {
    const transport = createEndpointTransport(options);
    if (transport.completePrompt === undefined) {
      return { reached: false };
    }
    const target = model ?? (await transport.listModels?.({ attempt: 1 }))?.[0]?.id ?? undefined;
    if (target === undefined) {
      return { reached: false };
    }
    await transport.completePrompt(
      { model: target, prompt: 'ping', maxOutputTokens: 1 },
      { attempt: 1 },
    );
    return { reached: true };
  } catch (error: unknown) {
    const { category, error: classified } = classifyFailure(error);
    return {
      reached: REACHED_CATEGORIES.has(category) || REACHED_CODES.has(classified.code),
      category,
      code: classified.code,
    };
  }
}
