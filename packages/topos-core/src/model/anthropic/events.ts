/**
 * Anthropic Messages 流事件 → 本包的 `ModelStreamChunk`；非流式响应 → `ModelCallResponse`。
 *
 * 与 OpenAI 形状的差异，每一条都决定了下面一段代码的形状：
 *
 *  1. **内容按块下标（`index`）组织**：`content_block_start` 声明块的类型，之后的增量只带下标。
 *     工具调用的 `id` 与名字只在开始事件里出现，本层维护 `index → 块`。
 *  2. **用量分两次到**：`message_start` 带输入侧（含缓存读写），`message_delta` 带累计输出量。
 *     `input_tokens` **不含**缓存命中与写入，因此不做减法（与 OpenAI 口径相反）。
 *  3. **流中途的失败是一条 `error` 事件**，没有状态码，错误类型就是全部判据——转成端点错误，
 *     分级交给 `retry.ts`。
 *  4. **思考块带签名**，续轮时必须原样回传；连同正文、工具调用的块序一起记进续传状态。
 *
 * 认不出的事件一律折成 `unknown`（读取端忽略）。
 */
import type { ToolCallRecord } from '../../session/types.js';
import type { ModelCallResponse, ModelStopReason, ModelStreamChunk, UsageField } from '../types.js';
import { createFillNoticeGate, createOnceNoticeGate } from '../usage.js';
import { parseToolInput } from '../tool-input.js';
import {
  createUsageMerger,
  type TransportGates,
  type UsageMerger,
  type UsageObservation,
  type UsageReportOptions,
} from '../openai/usage.js';

import { AnthropicEndpointError } from './errors.js';
import { ANTHROPIC_REPLAY_WIRE } from './request.js';

type Raw = Record<string, unknown>;

/** 线上用量字段名，`reported` 按它如实报。 */
export const ANTHROPIC_USAGE_WIRE_NAMES = {
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
  cacheReadTokens: 'cache_read_input_tokens',
  cacheWriteTokens: 'cache_creation_input_tokens',
} as const satisfies Readonly<Record<UsageField, string>>;

const STOP_REASONS: Readonly<Record<string, ModelStopReason>> = {
  end_turn: 'end_turn',
  tool_use: 'tool_use',
  max_tokens: 'max_output_tokens',
  stop_sequence: 'stop_sequence',
  refusal: 'refusal',
};

function recordOf(value: unknown): Raw {
  return typeof value === 'object' && value !== null ? (value as Raw) : {};
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stopOf(raw: unknown): { stopReason: ModelStopReason; rawStopReason?: string } {
  const reason = stringOf(raw);
  const known = STOP_REASONS[reason];
  if (known !== undefined) {
    return { stopReason: known };
  }
  return { stopReason: 'unknown', rawStopReason: reason === '' ? 'unknown' : reason };
}

/** `error` 事件或错误响应体 → 端点错误。错误类型原样作码，分级交给 `retry.ts`。 */
export function failureOf(error: Raw, status?: number): AnthropicEndpointError {
  const type = stringOf(error.type);
  const message = stringOf(error.message);
  return new AnthropicEndpointError(
    [message, type, 'error'].find((text) => text !== '') as string,
    {
      ...(status === undefined ? {} : { status }),
      ...(type === '' ? {} : { code: type, type }),
    },
  );
}

/** Anthropic 用量 → merger 认识的形状。只搬端点确实给了的字段。 */
function usageShapeOf(raw: unknown): Raw {
  const usage = recordOf(raw);
  const details: Raw = {};
  if (typeof usage.cache_read_input_tokens === 'number') {
    details.cached_tokens = usage.cache_read_input_tokens;
  }
  if (typeof usage.cache_creation_input_tokens === 'number') {
    details.cache_write_tokens = usage.cache_creation_input_tokens;
  }
  return {
    ...(typeof usage.input_tokens === 'number' ? { prompt_tokens: usage.input_tokens } : {}),
    ...(typeof usage.output_tokens === 'number' ? { completion_tokens: usage.output_tokens } : {}),
    ...(Object.keys(details).length === 0 ? {} : { prompt_tokens_details: details }),
  };
}

function usageMerger(): UsageMerger {
  // 输入量不含缓存命中：口径是确定的，不需要推断。
  return createUsageMerger({
    wireNames: ANTHROPIC_USAGE_WIRE_NAMES,
    cachedTokensIncludedInPrompt: false,
  });
}

interface UsageReport {
  readonly observed: UsageObservation;
  readonly fillNotice: readonly UsageField[];
}

function report(merger: UsageMerger, options: UsageReportOptions, gates: TransportGates) {
  const observed = merger.observe();
  options.onUsage?.(observed);
  return { observed, fillNotice: gates.fill.take(observed.filled) } satisfies UsageReport;
}

/** 续传状态里的一项：思考块原样，正文与工具调用只留位置记号。 */
function replayItemOf(block: Raw): Raw | undefined {
  if (block.type === 'thinking') {
    return { type: 'thinking', thinking: stringOf(block.thinking), signature: block.signature };
  }
  if (block.type === 'redacted_thinking') {
    return { type: 'redacted_thinking', data: block.data };
  }
  if (block.type === 'text') {
    return { type: 'text' };
  }
  if (block.type === 'tool_use') {
    return { type: 'tool_use', id: stringOf(block.id) };
  }
  return undefined;
}

/** 只有出现过思考块时才值得续传：纯正文与调用的块序就是消息本身的顺序。 */
function replayOf(items: readonly Raw[], model: string) {
  const thinks = items.some(
    (item) => item.type === 'thinking' || item.type === 'redacted_thinking',
  );
  return thinks ? { wire: ANTHROPIC_REPLAY_WIRE, model, items } : undefined;
}

export interface AnthropicTranslatorOptions extends UsageReportOptions {
  readonly model: string;
  readonly gates?: TransportGates | undefined;
  readonly onRawChunk?: ((raw: unknown) => void) | undefined;
}

export interface AnthropicTranslator {
  translate(raw: unknown): readonly ModelStreamChunk[];
}

interface OpenBlock {
  readonly type: string;
  readonly id: string;
  readonly name: string;
  thinking: string;
  signature: unknown;
  data: unknown;
}

function openBlockOf(block: Raw): OpenBlock {
  return {
    type: stringOf(block.type),
    id: stringOf(block.id),
    name: stringOf(block.name),
    thinking: stringOf(block.thinking),
    signature: block.signature,
    data: block.data,
  };
}

function deltaChunks(open: OpenBlock | undefined, delta: Raw): readonly ModelStreamChunk[] {
  if (open === undefined) {
    return [];
  }
  const kind = stringOf(delta.type);
  if (kind === 'text_delta') {
    return [{ type: 'text_delta', text: stringOf(delta.text) }];
  }
  if (kind === 'thinking_delta') {
    open.thinking += stringOf(delta.thinking);
    return [{ type: 'reasoning_delta', text: stringOf(delta.thinking) }];
  }
  if (kind === 'signature_delta') {
    open.signature = delta.signature;
    return [];
  }
  if (kind === 'input_json_delta' && open.type === 'tool_use') {
    const partialJson = stringOf(delta.partial_json);
    return partialJson === ''
      ? []
      : [{ type: 'tool_call_input_delta', callId: open.id, partialJson }];
  }
  return [];
}

export function createAnthropicTranslator(
  options: AnthropicTranslatorOptions,
): AnthropicTranslator {
  const gates = options.gates ?? {
    fill: createFillNoticeGate(),
    cacheScope: createOnceNoticeGate(),
  };
  const merger = usageMerger();
  const blocks = new Map<number, OpenBlock>();
  const replayItems: Raw[] = [];
  let stopRaw: unknown;

  const handlers: Readonly<Record<string, (event: Raw) => readonly ModelStreamChunk[]>> = {
    message_start: (event) => {
      const message = recordOf(event.message);
      merger.merge(usageShapeOf(message.usage));
      const id = message.id;
      return [{ type: 'message_start', ...(typeof id === 'string' ? { messageId: id } : {}) }];
    },
    content_block_start: (event) => {
      const open = openBlockOf(recordOf(event.content_block));
      blocks.set(Number(event.index), open);
      if (open.type === 'tool_use') {
        return [{ type: 'tool_call_start', callId: open.id, name: open.name }];
      }
      if (open.type === 'text' && stringOf(recordOf(event.content_block).text) !== '') {
        return [{ type: 'text_delta', text: stringOf(recordOf(event.content_block).text) }];
      }
      return [];
    },
    content_block_delta: (event) =>
      deltaChunks(blocks.get(Number(event.index)), recordOf(event.delta)),
    content_block_stop: (event) => {
      const open = blocks.get(Number(event.index));
      if (open === undefined) {
        return [];
      }
      const item = replayItemOf({ ...open });
      if (item !== undefined) {
        replayItems.push(item);
      }
      return open.type === 'tool_use' ? [{ type: 'tool_call_end', callId: open.id }] : [];
    },
    message_delta: (event) => {
      merger.merge(usageShapeOf(event.usage));
      stopRaw = recordOf(event.delta).stop_reason ?? stopRaw;
      return [];
    },
    message_stop: () => {
      const stop = stopOf(stopRaw);
      const replay = replayOf(replayItems, options.model);
      const usage = report(merger, options, gates);
      return [
        ...(replay === undefined ? [] : [{ type: 'reasoning_replay' as const, replay }]),
        {
          type: 'stop',
          reason: stop.stopReason,
          ...(stop.rawStopReason === undefined ? {} : { rawReason: stop.rawStopReason }),
        },
        {
          type: 'usage',
          usage: usage.observed.usage,
          ...(usage.fillNotice.length === 0 ? {} : { fillNotice: usage.fillNotice }),
        },
      ];
    },
    ping: () => [],
    error: (event) => {
      throw failureOf(recordOf(event.error));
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

function toolCallOf(block: Raw): ToolCallRecord {
  const callId = stringOf(block.id);
  const name = stringOf(block.name);
  const input = block.input;
  if (typeof input === 'string') {
    const parsed = parseToolInput(input);
    return parsed.ok
      ? { callId, name, input: parsed.value }
      : { callId, name, malformedInput: input };
  }
  return input === undefined ? { callId, name } : { callId, name, input };
}

/** 非流式响应 → 本包结果。终止原因与用量与流式共用同一组函数。 */
export function messagesResultOf(
  response: unknown,
  options: UsageReportOptions,
  gates: TransportGates,
  model: string,
): ModelCallResponse {
  const raw = recordOf(response);
  if (raw.type === 'error') {
    throw failureOf(recordOf(raw.error));
  }
  const text: string[] = [];
  const reasoning: string[] = [];
  const toolCalls: ToolCallRecord[] = [];
  const replayItems: Raw[] = [];
  for (const entry of Array.isArray(raw.content) ? raw.content : []) {
    const block = recordOf(entry);
    const item = replayItemOf(block);
    if (item !== undefined) {
      replayItems.push(item);
    }
    if (block.type === 'text') {
      text.push(stringOf(block.text));
    } else if (block.type === 'thinking') {
      reasoning.push(stringOf(block.thinking));
    } else if (block.type === 'tool_use') {
      toolCalls.push(toolCallOf(block));
    }
  }
  const merger = usageMerger();
  merger.merge(usageShapeOf(raw.usage));
  const usage = report(merger, options, gates);
  const replay = replayOf(replayItems, model);
  return {
    ...(typeof raw.id === 'string' ? { messageId: raw.id } : {}),
    text: text.join(''),
    reasoning: reasoning.filter((part) => part !== '').join('\n\n'),
    toolCalls,
    ...stopOf(raw.stop_reason),
    usage: usage.observed.usage,
    ...(usage.fillNotice.length === 0 ? {} : { fillNotice: usage.fillNotice }),
    ...(replay === undefined ? {} : { reasoningReplay: replay }),
  };
}
