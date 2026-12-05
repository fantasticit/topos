/**
 * chat completions 非流式响应 → 本包的 `ModelCallResponse`。
 *
 * 从 `transport.ts` 原样搬出：那个文件要容纳两种线上形状的分派，再留着这段解析就会
 * 越过单文件上限。逻辑一字未改，`transport.test.ts` 的非流式用例全绿即为证。
 */
import type { ToolCallRecord } from '../../session/types.js';
import type { ModelCallResponse, ModelStopReason } from '../types.js';
import { argumentsText, parseToolInput } from '../tool-input.js';

import { splitInlineReasoning } from './inline-reasoning.js';
import { createUsageMerger, type TransportGates, type UsageReportOptions } from './usage.js';

/**
 * 端点终止原因（非流式）→ 本包词汇表。与流式那份共用一张表，避免两条路各判各的。
 *
 * 表里没有、但端点确实给了值的，折成 `unknown` 并原样留痕（见 `stopOf`）——
 * 与流式那条路同一处置。
 */
const FINISH_REASONS: Readonly<Record<string, ModelStopReason>> = {
  stop: 'end_turn',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  length: 'max_output_tokens',
  content_filter: 'refusal',
};

/**
 * 非流式响应里的工具调用 → 本包的调用记录。
 *
 * 入参解析失败**不报错也不执行**：原文挂在 `malformedInput` 上，由循环把
 * 「你给的入参不是合法 JSON」当作工具结果回灌给模型让它重发（与流式那条路同一处置，
 * 见 `stream.ts` 的 `closeToolCall`）。两条路不能有两套判定标准。
 */
function toolCallsOf(raw: unknown): readonly ToolCallRecord[] {
  const calls = Array.isArray(raw) ? raw : [];
  return calls.map((entry) => {
    const call = entry as { id?: string; function?: { name?: string; arguments?: unknown } };
    const callId = call.id ?? '';
    const name = call.function?.name ?? '';
    const args = argumentsText(call.function?.arguments);
    if (args.trim() === '') {
      return { callId, name };
    }
    const parsed = parseToolInput(args);
    return parsed.ok
      ? { callId, name, input: parsed.value }
      : { callId, name, malformedInput: args };
  });
}

export function responseOf(
  completion: Record<string, unknown>,
  options: UsageReportOptions,
  gates: TransportGates,
  model: string,
): ModelCallResponse {
  const choice = (Array.isArray(completion.choices) ? completion.choices[0] : {}) as {
    message?: Record<string, unknown>;
    finish_reason?: string;
  };
  const message = choice.message ?? {};
  const merger = createUsageMerger(
    options.cachedTokensIncludedInPrompt === undefined
      ? {}
      : { cachedTokensIncludedInPrompt: options.cachedTokensIncludedInPrompt },
  );
  merger.merge(completion.usage);
  const observed = merger.observe();
  options.onUsage?.(observed);
  const toolCalls = toolCallsOf(message.tool_calls);
  const notice = gates.fill.take(observed.filled);
  const scopeNotice = observed.cacheScopeInferred === true && gates.cacheScope.take();
  const stop = stopOf(choice.finish_reason ?? '', toolCalls.length > 0);
  const reasoning = [message.reasoning_content, message.reasoning].find(
    (value) => typeof value === 'string' && value !== '',
  );
  const separated = splitInlineReasoning(
    typeof message.content === 'string' ? message.content : '',
    model,
  );
  const nativeReasoning = typeof reasoning === 'string' ? reasoning : '';
  const reasoningParts = [
    ...new Set([nativeReasoning, separated.reasoning].filter((part) => part !== '')),
  ];
  return {
    ...(typeof completion.id === 'string' ? { messageId: completion.id } : {}),
    text: separated.text,
    reasoning: reasoningParts.join('\n'),
    toolCalls,
    ...stop,
    usage: observed.usage,
    ...(notice.length === 0 ? {} : { fillNotice: notice }),
    ...(scopeNotice ? { cacheScopeNotice: true as const } : {}),
  };
}

/**
 * 非流式那条路的终止原因判定。与流式的 `stopChunkOf` 一一对应：
 * 端点说 `stop` 却发了工具调用时按工具调用记；**说了工具调用却一个都没给时折成
 * `unknown` 并留原文**（那个值解释不了这次响应，而正文不该因此被丢掉）；
 * 认不出的值同样折成 `unknown` 并留原文；
 * **端点什么都没说时仍然什么都不给**——那是「缺失」，由 `finalizeResult` 报错。
 */
function stopOf(
  finish: string,
  sawToolCall: boolean,
): { stopReason?: ModelStopReason; rawStopReason?: string } {
  if (finish === '') {
    return {};
  }
  const mapped = FINISH_REASONS[finish];
  if (mapped === undefined) {
    return { stopReason: 'unknown', rawStopReason: finish };
  }
  const reason = mapped === 'end_turn' && sawToolCall ? 'tool_use' : mapped;
  if (reason === 'tool_use' && !sawToolCall) {
    return { stopReason: 'unknown', rawStopReason: finish };
  }
  return { stopReason: reason };
}
