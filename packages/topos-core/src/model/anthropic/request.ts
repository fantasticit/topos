/**
 * 本包的历史投影 → Anthropic Messages（`POST /v1/messages`）请求体。
 *
 * 与 OpenAI 形状的差异，每一处都会让端点整体拒绝请求：
 *
 *  1. **系统提示词是顶层 `system` 字段**，不是一条消息。开头连续的系统消息并入它；中途出现的
 *     系统消息（语言提醒一类）以用户文本留在原位——挪到开头会改写前缀，缓存随之失效，
 *     而兼容端点未必认消息数组里的 `system` 角色。
 *  2. **工具结果是用户消息里的 `tool_result` 块**，靠 `tool_use_id` 与上一条助手消息的
 *     `tool_use` 块配对，且必须排在该用户消息内容的最前面。失败走原生的 `is_error`。
 *  3. **角色必须一问一答交替**。官方端点会合并相邻同角色消息，兼容端点未必，本层自己合并。
 *  4. **`max_tokens` 必填**。
 *  5. **思考块要原样回传**（带签名），且只回传同一线上形状、同一模型产出的那份——
 *     别的模型认不得这份签名。顺序按产出时记下的块序还原。
 *
 * 请求体不带任何缓存字段：缓存前缀的稳定性由追加式装配保证（design D4），
 * 显式断点不在本包的端口词汇里。
 */
import type { ModelContentBlock, ModelMessage } from '../../session/types.js';
import type { InlineMedia, ToolSchema, TransportRequest } from '../types.js';

/** Anthropic Messages 线上形状产出的推理续传状态的标识（`ReasoningReplay.wire`）。 */
export const ANTHROPIC_REPLAY_WIRE = 'anthropic-messages';

/**
 * 调用方没给输出上限时用的值。`max_tokens` 是必填字段，不填端点直接 400。
 *
 * 取 32000：当前各代模型的输出上限都不低于它，而流式下它不受请求超时约束。
 * 档案里配了输出上限的，以档案为准。
 */
export const DEFAULT_MAX_TOKENS = 32_000;

type Block = Record<string, unknown>;
interface WireMessage {
  readonly role: 'user' | 'assistant';
  readonly content: Block[];
}

function textOf(blocks: readonly ModelContentBlock[]): string {
  return blocks
    .filter((block) => block.kind === 'text')
    .map((block) => (block as { text: string }).text)
    .join('\n');
}

function imagesOf(message: ModelMessage, media: Readonly<Record<string, InlineMedia>>): Block[] {
  const images: Block[] = [];
  for (const block of message.content) {
    const inline = block.kind === 'blob' ? media[block.locator] : undefined;
    if (inline !== undefined && inline.mediaType.startsWith('image/')) {
      images.push({
        type: 'image',
        source: { type: 'base64', media_type: inline.mediaType, data: inline.base64 },
      });
    }
  }
  return images;
}

function toolResultsOf(message: ModelMessage): Block[] {
  return message.content
    .filter((block) => block.kind === 'tool_result')
    .map((block) => {
      const result = block as Extract<ModelContentBlock, { kind: 'tool_result' }>;
      return {
        type: 'tool_result',
        tool_use_id: result.callId,
        content: result.output,
        ...(result.isError === true ? { is_error: true } : {}),
      };
    });
}

function replayItemsOf(message: ModelMessage, model: string): readonly Block[] {
  for (const block of message.content) {
    if (
      block.kind === 'reasoning' &&
      block.replay?.wire === ANTHROPIC_REPLAY_WIRE &&
      block.replay.model === model
    ) {
      return block.replay.items.filter(
        (item): item is Block => typeof item === 'object' && item !== null,
      );
    }
  }
  return [];
}

/**
 * 助手消息的内容块。续传状态里记着产出时的块序：思考块原样、正文与工具调用只留位置记号
 * （`{type:'text'}` / `{type:'tool_use', id}`），内容取自消息本身——同一份正文不存两处。
 */
function assistantBlocks(message: ModelMessage, model: string): Block[] {
  const text = textOf(message.content);
  const calls = new Map(
    message.content
      .filter((block) => block.kind === 'tool_use')
      .map((block) => {
        const call = block as Extract<ModelContentBlock, { kind: 'tool_use' }>;
        const wire = {
          type: 'tool_use',
          id: call.callId,
          name: call.name,
          input: call.input ?? {},
        };
        return [call.callId, wire] as const;
      }),
  );
  const out: Block[] = [];
  let textPlaced = false;
  const placeText = (): void => {
    if (!textPlaced && text !== '') {
      out.push({ type: 'text', text });
    }
    textPlaced = true;
  };
  for (const item of replayItemsOf(message, model)) {
    if (item.type === 'thinking' || item.type === 'redacted_thinking') {
      out.push(item);
    } else if (item.type === 'text') {
      placeText();
    } else if (item.type === 'tool_use' && typeof item.id === 'string' && calls.has(item.id)) {
      out.push(calls.get(item.id) as Block);
      calls.delete(item.id);
    }
  }
  placeText();
  out.push(...calls.values());
  return out;
}

function blocksOf(message: ModelMessage, request: TransportRequest): WireMessage | undefined {
  const results = toolResultsOf(message);
  if (message.role === 'assistant') {
    const blocks = assistantBlocks(message, request.model);
    return blocks.length === 0 ? undefined : { role: 'assistant', content: blocks };
  }
  const text = textOf(message.content);
  const content: Block[] = [
    ...results,
    ...(text === '' ? [] : [{ type: 'text', text }]),
    ...imagesOf(message, request.inlineMedia ?? {}),
  ];
  return content.length === 0 ? undefined : { role: 'user', content };
}

/** 相邻同角色合并；工具结果块挪到合并后内容的最前面（端点要求它们先于其他块）。 */
function appendMerged(out: WireMessage[], next: WireMessage): void {
  const last = out[out.length - 1];
  if (last === undefined || last.role !== next.role) {
    out.push(next);
    return;
  }
  const merged = [...last.content, ...next.content];
  const results = merged.filter((block) => block.type === 'tool_result');
  const rest = merged.filter((block) => block.type !== 'tool_result');
  out[out.length - 1] = { role: last.role, content: [...results, ...rest] };
}

function splitSystem(messages: readonly ModelMessage[]): {
  readonly system: string;
  readonly rest: readonly ModelMessage[];
} {
  let index = 0;
  while (index < messages.length && messages[index]?.role === 'system') {
    index += 1;
  }
  const system = messages
    .slice(0, index)
    .map((message) => textOf(message.content))
    .filter((text) => text !== '')
    .join('\n\n');
  return { system, rest: messages.slice(index) };
}

function toolsOf(tools: readonly ToolSchema[]): readonly Block[] {
  return tools.map((tool) => ({
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    input_schema: tool.schema,
  }));
}

/**
 * 思考参数。
 *
 *  - 开关型（`thinking.type`）原样映射成 `thinking.type` 的 enabled / disabled——这是兼容端点
 *    沿用的写法；
 *  - 档位型映射成 `output_config.effort`，并开自适应思考（定额 `budget_tokens` 在当前各代模型上
 *    已被拒收）。思考摘要显式要回来，否则新模型默认只回空的思考块。
 *  - 两者都没有时不带任何思考字段，交给模型缺省。
 */
function thinkingOf(request: TransportRequest): Block {
  const toggle = request.thinking?.toggle;
  const effort = request.thinking?.effort;
  const out: Block = {};
  if (toggle?.parameter === 'thinking.type') {
    out.thinking = { type: toggle.enabled ? 'enabled' : 'disabled' };
  } else if (effort !== undefined) {
    out.thinking = { type: 'adaptive', display: 'summarized' };
  }
  if (effort !== undefined && toggle?.enabled !== false) {
    out.output_config = { effort };
  }
  return out;
}

export function buildMessagesRequest(request: TransportRequest): Record<string, unknown> {
  const { system, rest } = splitSystem(request.messages);
  const messages: WireMessage[] = [];
  for (const message of rest) {
    const wire = blocksOf(message, request);
    if (wire !== undefined) {
      appendMerged(messages, wire);
    }
  }
  const tools = request.tools ?? [];
  return {
    model: request.model,
    ...(system === '' ? {} : { system }),
    messages,
    max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
    stream: request.stream,
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.topP === undefined ? {} : { top_p: request.topP }),
    ...thinkingOf(request),
    ...(tools.length === 0 ? {} : { tools: toolsOf(tools) }),
  };
}
