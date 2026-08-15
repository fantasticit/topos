/**
 * **录制回放的解码器**：Anthropic `/v1/messages` 兼容端点的分块形态。
 *
 * 它曾经是本仓库唯一的传输层实现；本次改用官方 SDK 之后，**联网的那一半已经移除**，
 * 留下的只有把录制下来的原始 SSE 事件翻译成本包分块的那部分。留着它有两个理由：
 *
 *  1. `test/integration/fixtures/endpoint/` 里的录制是**真的从端点收下来的**证据，
 *     不是手写的期望值。没有解码器，那几份录制就变成了三个谁也读不懂的 JSON。
 *  2. 那台端点**同时提供两条兼容路径**，Anthropic 那条至今仍在服务。它的形态一旦变了，
 *     这份回放会红——而不是等下一次有人手动跑冒烟才发现。
 *
 * 新的传输层在 `src/model/openai/`，它的形态回归在 `test/model/openai/` 与
 * `test/integration/openai-shapes.test.ts`。
 *
 * 凭证绝不落任何文件——包括本文件、fixture 与失败信息。
 */
import {
  normalizeTransportUsage,
  type ModelStopReason,
  type ModelStreamChunk,
  type UsageField,
  type UsageObservation,
} from '@/model/index';
import { createFillNoticeGate } from '@/model/usage';

export type { UsageObservation };

/** 端点方言的用量字段名 → 本包的四项。**映射写在传输层，客户端不认识方言。** */
const USAGE_FIELD_NAMES: Readonly<Record<UsageField, string>> = {
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
  cacheReadTokens: 'cache_read_input_tokens',
  cacheWriteTokens: 'cache_creation_input_tokens',
};

export function mapUsage(raw: unknown): Record<string, unknown> {
  const record = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const mapped: Record<string, unknown> = {};
  for (const [field, wireName] of Object.entries(USAGE_FIELD_NAMES)) {
    const value = record[wireName];
    if (value !== undefined) {
      mapped[field] = value;
    }
  }
  return mapped;
}

/** 端点的终止原因 → 本包词汇表。认不出来就不发 `stop`，让客户端按「缺失」报错。 */
const STOP_REASONS: Readonly<Record<string, ModelStopReason>> = {
  end_turn: 'end_turn',
  tool_use: 'tool_use',
  max_tokens: 'max_output_tokens',
  stop_sequence: 'stop_sequence',
  refusal: 'refusal',
};

export interface TranslatorOptions {
  /** 预先声明该端点不回传的字段——**只为省掉那条提醒**，补零与否与它无关。 */
  readonly fill?: readonly UsageField[];
  readonly onUsage?: (observation: UsageObservation) => void;
  readonly onRawEvent?: (raw: unknown) => void;
}

interface Translator {
  /** 翻译一条端点事件；认不出来的一律返回空数组而不是让整条流失败。 */
  translate(raw: unknown): readonly ModelStreamChunk[];
  /** 流结束时补上终止原因与用量——这两项端点分散在多条事件里给。 */
  tail(): readonly ModelStreamChunk[];
}

/**
 * 一条流的翻译状态机。
 *
 * 抽成对象是为了让**录制下来的真实分块**能不联网重放
 * （`test/integration/endpoint-shapes.test.ts`）：端点形态一旦变了那条用例就红，
 * 而不是等下一次有人手动跑冒烟才发现。
 */
function createTranslator(options: TranslatorOptions = {}): Translator {
  const noticeGate = createFillNoticeGate(options.fill ?? []);
  const toolIds = new Map<number, string>();
  const reported = new Set<string>();
  let usage: Record<string, unknown> = {};
  let stop: string | undefined;

  const mergeUsage = (raw: unknown): void => {
    const record = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    for (const name of Object.values(USAGE_FIELD_NAMES)) {
      if (record[name] !== undefined) {
        reported.add(name);
      }
    }
    usage = { ...usage, ...mapUsage(raw) };
  };

  const onDelta = (event: Record<string, unknown>): readonly ModelStreamChunk[] => {
    const delta = (event.delta ?? {}) as Record<string, unknown>;
    if (delta.type === 'text_delta') {
      return [{ type: 'text_delta', text: String(delta.text ?? '') }];
    }
    if (delta.type === 'thinking_delta') {
      return [{ type: 'reasoning_delta', text: String(delta.thinking ?? '') }];
    }
    if (delta.type === 'input_json_delta') {
      const callId = toolIds.get(Number(event.index));
      return callId === undefined
        ? []
        : [
            {
              type: 'tool_call_input_delta',
              callId,
              partialJson: String(delta.partial_json ?? ''),
            },
          ];
    }
    return [];
  };

  const onBlockStart = (event: Record<string, unknown>): readonly ModelStreamChunk[] => {
    const block = (event.content_block ?? {}) as Record<string, unknown>;
    if (block.type !== 'tool_use') {
      return [];
    }
    const callId = String(block.id ?? '');
    toolIds.set(Number(event.index), callId);
    return [{ type: 'tool_call_start', callId, name: String(block.name ?? '') }];
  };

  const handlers: Record<string, (event: Record<string, unknown>) => readonly ModelStreamChunk[]> =
    {
      message_start: (event) => {
        const message = (event.message ?? {}) as Record<string, unknown>;
        mergeUsage(message.usage);
        const id = message.id;
        return [{ type: 'message_start', ...(typeof id === 'string' ? { messageId: id } : {}) }];
      },
      content_block_start: onBlockStart,
      content_block_delta: onDelta,
      content_block_stop: (event) => {
        const callId = toolIds.get(Number(event.index));
        return callId === undefined ? [] : [{ type: 'tool_call_end', callId }];
      },
      message_delta: (event) => {
        const delta = (event.delta ?? {}) as Record<string, unknown>;
        if (typeof delta.stop_reason === 'string') {
          stop = delta.stop_reason;
        }
        mergeUsage(event.usage);
        return [];
      },
    };

  return {
    translate(raw: unknown): readonly ModelStreamChunk[] {
      options.onRawEvent?.(raw);
      const event = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
      return handlers[String(event.type)]?.(event) ?? [];
    },

    tail(): readonly ModelStreamChunk[] {
      const chunks: ModelStreamChunk[] = [];
      const reason = stop === undefined ? undefined : STOP_REASONS[stop];
      if (reason !== undefined) {
        chunks.push({ type: 'stop', reason });
      }
      const normalized = normalizeTransportUsage({ raw: usage });
      options.onUsage?.({ ...normalized, reported: [...reported].sort() });
      const notice = noticeGate.take(normalized.filled);
      chunks.push({
        type: 'usage',
        usage: normalized.usage,
        ...(notice.length === 0 ? {} : { fillNotice: notice }),
      });
      return chunks;
    },
  };
}

/** 把一段 SSE 文本拆成 `data:` 载荷。整段一次给完时用它（重放录制用）。 */
export function* parseSseEvents(text: string): Generator<unknown> {
  for (const line of text.split('\n')) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload !== '' && payload !== '[DONE]') {
        yield JSON.parse(payload);
      }
    }
  }
}

/** 重放一串已解析的端点事件。不联网，供录制回归用。 */
export function* replayEvents(
  events: Iterable<unknown>,
  options: TranslatorOptions = {},
): Generator<ModelStreamChunk> {
  const translator = createTranslator(options);
  for (const raw of events) {
    yield* translator.translate(raw);
  }
  yield* translator.tail();
}
