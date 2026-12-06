/**
 * Anthropic Messages 线上形状传输层的桶。与 `openai/` 一样按失败方式拆文件：
 * 请求装配（`request.ts`）、事件翻译（`events.ts`）、错误映射（`errors.ts`）、流解析（`sse.ts`）。
 */
export type { AnthropicEndpointErrorInit } from './errors.js';
export { AnthropicEndpointError } from './errors.js';
export type { AnthropicTransportOptions } from './transport.js';
export { ANTHROPIC_VERSION, createAnthropicTransport } from './transport.js';
