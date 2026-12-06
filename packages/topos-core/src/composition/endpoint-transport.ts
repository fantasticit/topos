/**
 * 按渠道的线上协议具体化一份传输层。
 *
 * 渠道档案只记「这个端点说哪种线上形状」（`ModelChannel.protocol`），组合根据它在这里挑
 * 对应的适配器。两种形状都不认识任何具体端点，地址与凭证都由调用方显式给出。
 * 把选择收在一处：各组合根各写一份 `protocol === …` 分支的话，新增一种形状时
 * 总有一处被漏掉，而漏掉的那一处会拿着 Anthropic 的端点去发 OpenAI 形状的请求。
 */
import { createAnthropicTransport } from '../model/anthropic/transport.js';
import { createOpenAITransport } from '../model/openai/transport.js';
import type { ModelTransport } from '../model/types.js';
import type { UsageField } from '../model/usage.js';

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
  readonly fillUsage?: readonly UsageField[];
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export function isEndpointProtocol(value: unknown): value is EndpointProtocol {
  return (ENDPOINT_PROTOCOLS as readonly unknown[]).includes(value);
}

export function createEndpointTransport(options: EndpointTransportOptions): ModelTransport {
  const { protocol, ...rest } = options;
  return protocol === 'anthropic-messages'
    ? createAnthropicTransport(rest)
    : createOpenAITransport(rest);
}
