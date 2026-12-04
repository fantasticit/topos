/**
 * 本包的历史投影 → `/v1/responses` 请求体。
 *
 * 与 chat completions 的形状差异，每一处都会让端点整体拒绝请求：
 *
 *  1. **历史是一串类型化的项**，不是角色消息数组：工具调用是独立的 `function_call` 项，
 *     结果是 `function_call_output` 项，靠 `call_id` 配对。
 *  2. **function_call 不带 `id`**。带上 `fc_…` 形式的 id，服务端会要求同时给出它前面那条
 *     reasoning 项，缺了就 400。
 *  3. **开头的系统提示词并入 `instructions`**；中途出现的系统消息（语言提醒一类）写成
 *     `developer` 消息留在原位——挪到开头会改写前缀，自动缓存随之失效（design D4）。
 *  4. **工具是扁平形状**且 `strict` 必填：设 `true` 要求所有 schema 都是全量 required，
 *     现有工具 schema 不保证满足，故固定 `false`。
 *
 * `store:false`：历史在本地，靠投影重建（压缩、视图折叠、分叉都会改写它），依赖服务端
 * 链路的 `previous_response_id` 与这些机制冲突。请求体同样不带任何缓存字段。
 */
import type { ModelContentBlock, ModelMessage } from '../../session/types.js';
import type { InlineMedia, ToolSchema, TransportRequest } from '../types.js';

import { ERROR_PREFIX } from './request.js';
import { RESPONSES_REPLAY_WIRE } from './wire-api.js';

type Item = Record<string, unknown>;
type InputImage = {
  readonly type: 'input_image';
  readonly image_url: string;
  readonly detail: 'auto';
};

function textOf(blocks: readonly ModelContentBlock[]): string {
  return blocks
    .filter((block) => block.kind === 'text')
    .map((block) => (block as { text: string }).text)
    .join('\n');
}

function imagesOf(
  message: ModelMessage,
  media: Readonly<Record<string, InlineMedia>>,
): InputImage[] {
  const images: InputImage[] = [];
  for (const block of message.content) {
    const inline = block.kind === 'blob' ? media[block.locator] : undefined;
    if (inline !== undefined && inline.mediaType.startsWith('image/')) {
      images.push({
        type: 'input_image',
        image_url: `data:${inline.mediaType};base64,${inline.base64}`,
        detail: 'auto',
      });
    }
  }
  return images;
}

function outputsOf(message: ModelMessage): Item[] {
  return message.content
    .filter((block) => block.kind === 'tool_result')
    .map((block) => {
      const result = block as Extract<ModelContentBlock, { kind: 'tool_result' }>;
      return {
        type: 'function_call_output',
        call_id: result.callId,
        output: result.isError === true ? `${ERROR_PREFIX}${result.output}` : result.output,
      };
    });
}

/**
 * 这一步可回放的续传项。**只认同一线上形状、同一模型产出的**：别的模型解不开这份加密
 * 内容，服务端会整体 400；来自 chat completions 那条路的纯文字推理一律不回放。
 */
function replayOf(message: ModelMessage, model: string): readonly Item[] {
  for (const block of message.content) {
    if (
      block.kind === 'reasoning' &&
      block.replay?.wire === RESPONSES_REPLAY_WIRE &&
      block.replay.model === model
    ) {
      return block.replay.items.filter(
        (item): item is Item => typeof item === 'object' && item !== null,
      );
    }
  }
  return [];
}

function assistantItems(message: ModelMessage, model: string): Item[] {
  const replay = replayOf(message, model);
  const items: Item[] = replay.filter((item) => item.type === 'reasoning');
  const phase = replay.find((item) => item.type === 'message')?.phase;
  const text = textOf(message.content);
  if (text !== '') {
    items.push({
      type: 'message',
      role: 'assistant',
      content: text,
      ...(typeof phase === 'string' ? { phase } : {}),
    });
  }
  for (const block of message.content) {
    if (block.kind === 'tool_use') {
      items.push({
        type: 'function_call',
        call_id: block.callId,
        name: block.name,
        arguments: JSON.stringify(block.input ?? {}),
      });
    }
  }
  return items;
}

function userItems(message: ModelMessage, images: readonly InputImage[]): Item[] {
  const text = textOf(message.content);
  if (images.length > 0) {
    const textPart = text === '' ? [] : [{ type: 'input_text', text }];
    return [{ type: 'message', role: 'user', content: [...textPart, ...images] }];
  }
  return text === '' ? [] : [{ type: 'message', role: 'user', content: text }];
}

/** 一条本包消息 → 零到多项；工具结果带的图交回调用方，等这一批 output 排完再发。 */
function itemsOf(
  message: ModelMessage,
  request: TransportRequest,
): { readonly items: readonly Item[]; readonly toolImages: readonly InputImage[] } {
  const outputs = outputsOf(message);
  const images = imagesOf(message, request.inlineMedia ?? {});
  if (message.role === 'tool') {
    return { items: outputs, toolImages: images };
  }
  if (message.role === 'assistant') {
    return { items: [...outputs, ...assistantItems(message, request.model)], toolImages: [] };
  }
  if (message.role === 'system') {
    const text = textOf(message.content);
    const developer = text === '' ? [] : [{ type: 'message', role: 'developer', content: text }];
    return { items: [...outputs, ...developer], toolImages: [] };
  }
  return { items: [...outputs, ...userItems(message, images)], toolImages: [] };
}

/** 开头连续的系统消息并入 `instructions`，其余原位保留。 */
function splitInstructions(messages: readonly ModelMessage[]): {
  readonly instructions: string;
  readonly rest: readonly ModelMessage[];
} {
  let index = 0;
  while (index < messages.length && messages[index]?.role === 'system') {
    index += 1;
  }
  const instructions = messages
    .slice(0, index)
    .map((message) => textOf(message.content))
    .filter((text) => text !== '')
    .join('\n\n');
  return { instructions, rest: messages.slice(index) };
}

function inputOf(messages: readonly ModelMessage[], request: TransportRequest): Item[] {
  const out: Item[] = [];
  let pending: InputImage[] = [];
  const flush = (): void => {
    if (pending.length > 0) {
      out.push({ type: 'message', role: 'user', content: pending });
      pending = [];
    }
  };
  for (const message of messages) {
    const { items, toolImages } = itemsOf(message, request);
    if (message.role !== 'tool') {
      flush();
    }
    out.push(...items);
    pending.push(...toolImages);
  }
  flush();
  return out;
}

function toolsOf(tools: readonly ToolSchema[]): readonly Item[] {
  return tools.map((tool) => ({
    type: 'function',
    name: tool.name,
    description: tool.description ?? '',
    parameters: tool.schema,
    strict: false,
  }));
}

/**
 * 推理强度。**只有 effort 有值时才带 `reasoning`**：非推理模型收到它会 400。
 * 带了就同时索要加密推理内容——`store:false` 下那是续传推理的唯一载体。
 * `thinking.toggle` 在这个接口上没有对应参数，忽略。
 */
function reasoningOf(request: TransportRequest): Item {
  const effort = request.thinking?.effort;
  return effort === undefined
    ? {}
    : { reasoning: { effort }, include: ['reasoning.encrypted_content'] };
}

export function buildResponsesRequest(request: TransportRequest): Record<string, unknown> {
  const { instructions, rest } = splitInstructions(request.messages);
  const tools = request.tools ?? [];
  return {
    model: request.model,
    ...(instructions === '' ? {} : { instructions }),
    input: inputOf(rest, request),
    stream: request.stream,
    store: false,
    ...(request.maxOutputTokens === undefined
      ? {}
      : { max_output_tokens: request.maxOutputTokens }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.topP === undefined ? {} : { top_p: request.topP }),
    ...reasoningOf(request),
    ...(tools.length === 0 ? {} : { tools: toolsOf(tools) }),
  };
}
