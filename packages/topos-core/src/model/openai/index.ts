/**
 * OpenAI 形状传输层的桶。
 *
 * 四个文件各管一处形状差异（design D3），拆开是因为它们的失败方式互不相干：
 * 请求装配错了端点整体拒绝，分块翻译错了内容悄悄丢失，用量映射错了账单错一个数量级，
 * 错误映射错了重试策略整体失灵。混在一个文件里，一次失败要读四份代码才能定位。
 */
export type { ChunkTranslator, ChunkTranslatorOptions } from './chunks.js';
export { createChunkTranslator, translateChunks } from './chunks.js';

export type { EndpointErrorOptions, OpenAIEndpointErrorInit } from './errors.js';
export {
  OpenAIEndpointError,
  connectionCodeOf,
  retryAfterMsOf,
  toEndpointError,
} from './errors.js';

export type { RequestBuildOptions } from './request.js';
export { buildChatRequest } from './request.js';

export type { UsageMerger, UsageMergerOptions, UsageObservation } from './usage.js';
export { OPENAI_USAGE_WIRE_NAMES, createUsageMerger } from './usage.js';

export type { OpenAITransportOptions } from './transport.js';
export type { OpenAIWireApi } from './wire-api.js';
export { createOpenAITransport } from './transport.js';
