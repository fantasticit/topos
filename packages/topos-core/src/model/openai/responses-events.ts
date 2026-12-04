/**
 * Responses 流事件 → 本包的 `ModelStreamChunk`；非流式 `Response` → `ModelCallResponse`。
 *
 * 与 chat completions 分块的差异，每一条都决定了下面一段代码的形状：
 *
 *  1. **事件是类型化的**（`response.output_text.delta` 一类），终止原因与用量只在终态事件
 *     （`completed` / `incomplete`）里出现一次，所以不需要流尾补齐。
 *  2. **参数增量只带 `item_id`，不带 `call_id`**。`call_id` 只在 `output_item.added` 里出现，
 *     本层必须自己维护 `item_id → call_id`：按 `call_id` 去找，两个并行调用交错发增量时
 *     第二个调用的参数会找不到主人。
 *  3. **`response.failed` 不会被 SDK 抛出**，错误在 `response.error` 里，由本层转成端点错误；
 *     `type: 'error'` 的事件在 SDK 7.4.0 里同样原样交出来（它只认顶层 `error` 键）。
 *
 * 认不出的事件一律折成 `unknown`（读取端忽略），端点加一个新事件不该把所有运行打挂。
 */
import type { ToolCallRecord } from '../../session/types.js';
import type {
  ModelCallResponse,
  ModelStopReason,
  ModelStreamChunk,
  ReasoningReplay,
  UsageField,
} from '../types.js';
import { createFillNoticeGate, createOnceNoticeGate } from '../usage.js';
import { parseToolInput } from '../tool-input.js';

import { OpenAIEndpointError } from './errors.js';
import {
  RESPONSES_USAGE_WIRE_NAMES,
  createUsageMerger,
  responsesUsageOf,
  type TransportGates,
  type UsageObservation,
  type UsageReportOptions,
} from './usage.js';
import { RESPONSES_REPLAY_WIRE } from './wire-api.js';

type Raw = Record<string, unknown>;

export interface ResponsesTranslatorOptions extends UsageReportOptions {
  readonly model: string;
  readonly gates?: TransportGates | undefined;
  readonly onRawChunk?: ((raw: unknown) => void) | undefined;
}

export interface ResponsesTranslator {
  /** 翻译一条事件；失败类事件直接抛端点错误。 */
  translate(raw: unknown): readonly ModelStreamChunk[];
}

/** 一次响应里与终止原因判定有关的事实。流式与非流式共用同一份判定。 */
interface ResponseFacts {
  sawFunctionCall: boolean;
  sawRefusal: boolean;
  sawText: boolean;
}

function recordOf(value: unknown): Raw {
  return typeof value === 'object' && value !== null ? (value as Raw) : {};
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 终态 → 终止原因。`completed` 时有工具调用即 `tool_use`；只见拒答没见正文记 `refusal`。
 * `incomplete` 按原因分：输出上限 → 截断，内容过滤 → 拒答，其余折成 `unknown` 并留原文。
 */
function stopOfResponse(
  response: Raw,
  facts: ResponseFacts,
): { stopReason: ModelStopReason; rawStopReason?: string } {
  const status = stringOf(response.status);
  if (status === 'completed') {
    if (facts.sawFunctionCall) {
      return { stopReason: 'tool_use' };
    }
    return { stopReason: facts.sawRefusal && !facts.sawText ? 'refusal' : 'end_turn' };
  }
  if (status === 'incomplete') {
    const reason = stringOf(recordOf(response.incomplete_details).reason);
    if (reason === 'max_output_tokens') {
      return { stopReason: 'max_output_tokens' };
    }
    if (reason === 'content_filter') {
      return { stopReason: 'refusal' };
    }
    return { stopReason: 'unknown', rawStopReason: reason === '' ? status : reason };
  }
  return { stopReason: 'unknown', rawStopReason: status === '' ? 'unknown' : status };
}

/** `response.failed` / `type:'error'` → 端点错误。码原样保留，分级交给 `retry.ts`。 */
function failureOf(error: Raw): OpenAIEndpointError {
  const code = stringOf(error.code);
  const message = stringOf(error.message);
  // 端点没给说明时原样交出它的错误码（与其他端点错误一样是端点原文），不在本层编新文字。
  const raw = [message, code, 'response.failed'].find((text) => text !== '') as string;
  return new OpenAIEndpointError(raw, {
    ...(code === '' ? {} : { code }),
  });
}

interface UsageReport {
  readonly observed: UsageObservation;
  readonly fillNotice: readonly UsageField[];
  readonly cacheScopeNotice: boolean;
}

function reportUsage(
  raw: unknown,
  options: UsageReportOptions,
  gates: TransportGates,
): UsageReport {
  const merger = createUsageMerger({
    wireNames: RESPONSES_USAGE_WIRE_NAMES,
    ...(options.cachedTokensIncludedInPrompt === undefined
      ? {}
      : { cachedTokensIncludedInPrompt: options.cachedTokensIncludedInPrompt }),
  });
  merger.merge(responsesUsageOf(raw));
  const observed = merger.observe();
  options.onUsage?.(observed);
  return {
    observed,
    fillNotice: gates.fill.take(observed.filled),
    cacheScopeNotice: observed.cacheScopeInferred === true && gates.cacheScope.take(),
  };
}

function usageChunkOf(report: UsageReport): ModelStreamChunk {
  return {
    type: 'usage',
    usage: report.observed.usage,
    ...(report.fillNotice.length === 0 ? {} : { fillNotice: report.fillNotice }),
    ...(report.cacheScopeNotice ? { cacheScopeNotice: true as const } : {}),
  };
}

/**
 * 一个已完成的输出项里**需要续传的部分**：带加密内容的 reasoning 项原样保留（不带的不收——
 * `store:false` 下回放它会被按 id 查找而 400），消息项只留 `phase`（新模型续轮时要原样回传）。
 * 正文与工具调用不收：它们已经在 `assistant.message` 的 `text` / `toolCalls` 里了。
 */
function replayItemOf(item: Raw): Raw | undefined {
  if (item.type === 'reasoning' && typeof item.encrypted_content === 'string') {
    return {
      type: 'reasoning',
      id: stringOf(item.id),
      encrypted_content: item.encrypted_content,
      summary: Array.isArray(item.summary) ? item.summary : [],
    };
  }
  if (item.type === 'message' && typeof item.phase === 'string') {
    return { type: 'message', phase: item.phase };
  }
  return undefined;
}

function replayOf(items: readonly Raw[], model: string): ReasoningReplay | undefined {
  return items.length === 0 ? undefined : { wire: RESPONSES_REPLAY_WIRE, model, items };
}

/** 正在拼装中的一次调用：`call_id` 与名字来自 `output_item.added`。 */
interface PendingCall {
  readonly callId: string;
  readonly name: string;
  sawDelta: boolean;
}

interface CallTracker {
  start(item: Raw): readonly ModelStreamChunk[];
  argumentsDelta(event: Raw): readonly ModelStreamChunk[];
  finish(item: Raw): readonly ModelStreamChunk[];
}

/**
 * `item_id → call_id` 的归并。增量事件只带 `item_id`，**按 `call_id` 或「最近开始的那次
 * 调用」去找都是错的**：两个并行调用交错发增量时，参数会拼到别人头上。
 */
function createCallTracker(facts: ResponseFacts): CallTracker {
  const calls = new Map<string, PendingCall>();

  const startCall = (item: Raw): readonly ModelStreamChunk[] => {
    const itemId = stringOf(item.id);
    const callId = stringOf(item.call_id);
    const name = stringOf(item.name);
    calls.set(itemId, { callId, name, sawDelta: false });
    facts.sawFunctionCall = true;
    return [{ type: 'tool_call_start', callId, name }];
  };

  const argumentsDelta = (event: Raw): readonly ModelStreamChunk[] => {
    const pending = calls.get(stringOf(event.item_id));
    const delta = stringOf(event.delta);
    if (pending === undefined || delta === '') {
      return [];
    }
    pending.sawDelta = true;
    return [{ type: 'tool_call_input_delta', callId: pending.callId, partialJson: delta }];
  };

  const finishCall = (item: Raw): readonly ModelStreamChunk[] => {
    const started = calls.has(stringOf(item.id)) ? [] : startCall(item);
    const pending = calls.get(stringOf(item.id)) as PendingCall;
    const args = stringOf(item.arguments);
    const fill: ModelStreamChunk[] =
      !pending.sawDelta && args !== ''
        ? [{ type: 'tool_call_input_delta', callId: pending.callId, partialJson: args }]
        : [];
    return [...started, ...fill, { type: 'tool_call_end', callId: pending.callId }];
  };

  return { start: startCall, argumentsDelta, finish: finishCall };
}

export function createResponsesTranslator(
  options: ResponsesTranslatorOptions,
): ResponsesTranslator {
  const gates = options.gates ?? {
    fill: createFillNoticeGate(),
    cacheScope: createOnceNoticeGate(),
  };
  const facts: ResponseFacts = { sawFunctionCall: false, sawRefusal: false, sawText: false };
  const calls = createCallTracker(facts);
  const replayItems: Raw[] = [];
  let reasoningSection: string | undefined;

  const reasoningDelta = (event: Raw, section: string): readonly ModelStreamChunk[] => {
    const delta = stringOf(event.delta);
    if (delta === '') {
      return [];
    }
    const gap = reasoningSection !== undefined && reasoningSection !== section ? '\n\n' : '';
    reasoningSection = section;
    return [{ type: 'reasoning_delta', text: `${gap}${delta}` }];
  };

  const terminal = (event: Raw): readonly ModelStreamChunk[] => {
    const response = recordOf(event.response);
    const stop = stopOfResponse(response, facts);
    const replay = replayOf(replayItems, options.model);
    return [
      ...(replay === undefined ? [] : [{ type: 'reasoning_replay' as const, replay }]),
      {
        type: 'stop',
        reason: stop.stopReason,
        ...(stop.rawStopReason === undefined ? {} : { rawReason: stop.rawStopReason }),
      },
      usageChunkOf(reportUsage(response.usage, options, gates)),
    ];
  };

  const handlers: Readonly<Record<string, (event: Raw) => readonly ModelStreamChunk[]>> = {
    'response.created': (event) => {
      const id = recordOf(event.response).id;
      return [{ type: 'message_start', ...(typeof id === 'string' ? { messageId: id } : {}) }];
    },
    'response.output_text.delta': (event) => {
      facts.sawText = true;
      return [{ type: 'text_delta', text: stringOf(event.delta) }];
    },
    'response.refusal.delta': (event) => {
      facts.sawRefusal = true;
      return [{ type: 'text_delta', text: stringOf(event.delta) }];
    },
    'response.reasoning_summary_text.delta': (event) =>
      reasoningDelta(event, `${stringOf(event.item_id)}#${String(event.summary_index)}`),
    'response.reasoning_text.delta': (event) =>
      reasoningDelta(event, `${stringOf(event.item_id)}@${String(event.content_index)}`),
    'response.output_item.added': (event) => {
      const item = recordOf(event.item);
      return item.type === 'function_call' ? calls.start(item) : [];
    },
    'response.function_call_arguments.delta': (event) => calls.argumentsDelta(event),
    'response.output_item.done': (event) => {
      const item = recordOf(event.item);
      const kept = replayItemOf(item);
      if (kept !== undefined) {
        replayItems.push(kept);
      }
      return item.type === 'function_call' ? calls.finish(item) : [];
    },
    'response.completed': terminal,
    'response.incomplete': terminal,
    'response.failed': (event) => {
      throw failureOf(recordOf(recordOf(event.response).error));
    },
    error: (event) => {
      throw failureOf(event);
    },
  };

  return {
    translate(raw: unknown): readonly ModelStreamChunk[] {
      options.onRawChunk?.(raw);
      const event = recordOf(raw);
      const handler = handlers[stringOf(event.type)];
      return handler === undefined ? [{ type: 'unknown', raw }] : handler(event);
    },
  };
}

function toolCallOf(item: Raw): ToolCallRecord {
  const callId = stringOf(item.call_id);
  const name = stringOf(item.name);
  const args = stringOf(item.arguments);
  if (args.trim() === '') {
    return { callId, name };
  }
  const parsed = parseToolInput(args);
  return parsed.ok ? { callId, name, input: parsed.value } : { callId, name, malformedInput: args };
}

/** 非流式 `output[]` 的逐项收集。 */
interface OutputParts {
  readonly text: string[];
  readonly reasoning: string[];
  readonly toolCalls: ToolCallRecord[];
  readonly replay: Raw[];
  readonly facts: ResponseFacts;
}

function collectMessage(item: Raw, parts: OutputParts): void {
  for (const part of Array.isArray(item.content) ? item.content : []) {
    const content = recordOf(part);
    if (content.type === 'output_text') {
      parts.text.push(stringOf(content.text));
      parts.facts.sawText = true;
    } else if (content.type === 'refusal') {
      parts.text.push(stringOf(content.refusal));
      parts.facts.sawRefusal = true;
    }
  }
}

function collectOutput(output: unknown): OutputParts {
  const parts: OutputParts = {
    text: [],
    reasoning: [],
    toolCalls: [],
    replay: [],
    facts: { sawFunctionCall: false, sawRefusal: false, sawText: false },
  };
  for (const raw of Array.isArray(output) ? output : []) {
    const item = recordOf(raw);
    const kept = replayItemOf(item);
    if (kept !== undefined) {
      parts.replay.push(kept);
    }
    if (item.type === 'message') {
      collectMessage(item, parts);
    } else if (item.type === 'function_call') {
      parts.toolCalls.push(toolCallOf(item));
      parts.facts.sawFunctionCall = true;
    } else if (item.type === 'reasoning') {
      for (const summary of Array.isArray(item.summary) ? item.summary : []) {
        parts.reasoning.push(stringOf(recordOf(summary).text));
      }
    }
  }
  return parts;
}

/**
 * 非流式响应 → 本包结果。终止原因与用量**与流式共用同一组函数**，两条路不能各判各的。
 * 整体状态为 `failed` 时与流式的 `response.failed` 同一处置：抛端点错误。
 */
export function responsesResultOf(
  response: unknown,
  options: UsageReportOptions,
  gates: TransportGates,
  model: string,
): ModelCallResponse {
  const raw = recordOf(response);
  if (raw.status === 'failed') {
    throw failureOf(recordOf(raw.error));
  }
  const parts = collectOutput(raw.output);
  const stop = stopOfResponse(raw, parts.facts);
  const report = reportUsage(raw.usage, options, gates);
  const replay = replayOf(parts.replay, model);
  return {
    ...(typeof raw.id === 'string' ? { messageId: raw.id } : {}),
    text: parts.text.join(''),
    reasoning: parts.reasoning.filter((text) => text !== '').join('\n\n'),
    toolCalls: parts.toolCalls,
    ...stop,
    usage: report.observed.usage,
    ...(report.fillNotice.length === 0 ? {} : { fillNotice: report.fillNotice }),
    ...(report.cacheScopeNotice ? { cacheScopeNotice: true as const } : {}),
    ...(replay === undefined ? {} : { reasoningReplay: replay }),
  };
}
