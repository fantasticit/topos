/**
 * 模型客户端子模块的桶。
 *
 * **刻意只转出类型、纯函数与两个工厂**：`createModelClient` / `createCacheAssembler`
 * 是本模块的装配入口，具体传输层由组合根按配置注入（与 `SandboxSeam` 同一规矩）。
 * 本模块自己不认识任何端点，也不该认识。
 *
 * 本桶尚未接进包入口 `src/index.ts`：循环（P3 第 4 节）落地后，模型客户端才会
 * 有真正的包外消费者；在那之前把它转出去只会把一组还会改的签名变成公开契约。
 */
export type {
  AuxiliaryPromptRequest,
  Adaptation,
  AssembledCache,
  CacheSegmentKind,
  CacheSegment,
  CacheViolation,
  CacheViolationKind,
  EmbeddingTransportRequest,
  FailureCategory,
  InlineMedia,
  ModelCallRequest,
  ModelCallResponse,
  ModelCallResult,
  ModelCatalogEntry,
  ModelDegradation,
  ModelDegradationKind,
  ModelErrorCode,
  ModelErrorInit,
  ModelEventSink,
  ModelStopReason,
  ModelStreamChunk,
  ModelTelemetrySink,
  ModelTransport,
  ModelUsage,
  ToolSchema,
  TransportContext,
  TransportRequest,
} from './types.js';
export {
  ADAPTATIONS,
  CACHE_SEGMENT_KINDS,
  CACHE_VIOLATION_KINDS,
  FAILURE_CATEGORIES,
  MODEL_DEGRADATION_KINDS,
  MODEL_ERROR_CODES,
  MODEL_STOP_REASONS,
  MODEL_USAGE_FIELDS,
  ModelError,
  isModelError,
  isModelStopReason,
} from './types.js';

export type { ContextOverflowPhrase } from './overflow.js';
export {
  CONTEXT_OVERFLOW_CODES,
  CONTEXT_OVERFLOW_PATTERNS,
  CONTEXT_OVERFLOW_PHRASES,
  isContextOverflowCode,
  isContextOverflowMessage,
} from './overflow.js';

export type { NormalizeUsageInput, NormalizedUsage, UsageField } from './usage.js';
export { CACHE_USAGE_FIELDS, normalizeTransportUsage } from './usage.js';

export type { RedactOptions, RedactionRule } from './redact.js';
export { REDACTION_PLACEHOLDER, REDACTION_RULES, redactSecrets } from './redact.js';

export type { ResultDraft, RunStop, RunStopInput, RunStopReason } from './result.js';
export { argumentsText, parseToolInput, type ToolInputParse } from './tool-input.js';
export {
  RUN_STOP_REASONS,
  accumulateUsage,
  finalizeResult,
  parseUsage,
  resolveRunStop,
} from './result.js';

export type { DeliveryTracker, StreamReaderOptions } from './stream.js';
export { createDeliveryTracker, readModelStream } from './stream.js';

export type {
  CategoryPolicy,
  ClassifiedFailure,
  RetryAttemptInfo,
  RetryOptions,
  RetryStrategy,
} from './retry.js';
export { RETRY_POLICIES, RETRY_STRATEGIES, callWithRetry, classifyFailure } from './retry.js';

export type {
  CacheAssembler,
  CacheAssemblerOptions,
  CacheAssemblyInput,
  CacheBaseline,
  CacheTelemetryInput,
} from './cache.js';
export {
  CACHE_TELEMETRY_KEYS,
  cacheTelemetryFields,
  checkAppendOnly,
  createCacheAssembler,
} from './cache.js';

/**
 * 限流闸。**造它的是部署方**：额度只写在各家端点的文档里，本包不猜也不内置
 * （与 `AgentContextConfig.limitTokens` 同一条裁决）。它必须能从桶里拿到，
 * 否则宿主没有办法造出那**一个**要被父派生运行共用的实例。
 */
export type {
  ModelRateLimiter,
  ModelRateLimiterOptions,
  RateLimitAcquireOptions,
  RateLimitQueueInfo,
} from './rate-limit.js';
export { DEFAULT_RATE_LIMIT_WINDOW_MS, createModelRateLimiter } from './rate-limit.js';

export type {
  ModelCallOptions,
  ModelCallOutcome,
  ModelClient,
  ModelClientOptions,
} from './client.js';
export { MODEL_TELEMETRY_KEYS, createModelClient } from './client.js';

/**
 * OpenAI 形状的传输层。
 *
 * **这不是"一个端点的实现"，是一种线上形状的实现**——两者的区别就是这一行能不能
 * 出现在这里。它自己不认识任何端点：`baseUrl` 必填、`apiKey` 可空（本地端点不校验凭据），
 * 且刻意不读环境变量。OpenAI 的接口形状是当前的事实标准，绝大多数端点（各家云服务、本地推理服务）
 * 都提供兼容层，因此这一份适配器覆盖的是"大多数端点"，而不是"某一家端点"。
 *
 * 仍然禁止出现在这里的是**某个具体端点的工厂**（`createXxxCloudClient` 之类）：
 * 那种东西一旦转出去，「换端点只换配置」的承诺当场作废。
 */
export type {
  ChunkTranslator,
  ChunkTranslatorOptions,
  OpenAIEndpointErrorInit,
  OpenAITransportOptions,
  RequestBuildOptions,
  UsageMergerOptions,
  UsageObservation,
} from './openai/index.js';
export {
  OPENAI_USAGE_WIRE_NAMES,
  OpenAIEndpointError,
  buildChatRequest,
  connectionCodeOf,
  createChunkTranslator,
  createOpenAITransport,
  retryAfterMsOf,
  translateChunks,
} from './openai/index.js';

/**
 * Anthropic Messages 线上形状：与上面同理，是一种形状而不是一家端点——官方接口之外，
 * 一批 Coding Plan 与中转服务也以这个形状提供服务。按渠道协议挑适配器的唯一入口是
 * 装配层的 `createEndpointTransport`（`composition/endpoint-transport.ts`）。
 */
export type { AnthropicEndpointErrorInit, AnthropicTransportOptions } from './anthropic/index.js';
export {
  ANTHROPIC_VERSION,
  AnthropicEndpointError,
  createAnthropicTransport,
} from './anthropic/index.js';

export { estimateContextTokens, estimateValueTokens } from './context-tokens.js';
export { replaysReasoning } from './thinking.js';
