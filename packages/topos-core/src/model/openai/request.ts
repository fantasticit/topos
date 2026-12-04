/**
 * 本包的历史投影 → OpenAI 形状的请求体。
 *
 * 两处与旧形状不同，都会让端点整体拒绝请求而不是"少一点效果"：
 *
 *  1. **工具结果是独立的 `tool` 消息**，不是塞在用户消息里的一个内容块，且必须靠
 *     `tool_call_id` 与前一条助手消息里的调用一一配对。
 *  2. **系统提示词是一条 `system` 消息**，不是顶层字段。
 *
 * **请求体里没有任何缓存字段**（design D4）：显式断点在这个接口上不存在，缓存由端点
 * 对稳定前缀自动施加。`TransportRequest.cache` 因此被本文件完全忽略——留着它是给
 * 部署方自己实现的、仍认显式标记的传输层用的。
 */
import type { ModelContentBlock, ModelMessage } from '../../session/types.js';
import type { InlineMedia, ToolSchema, TransportRequest } from '../types.js';
import { replaysReasoning, thinkingParameters } from '../thinking.js';

export interface RequestBuildOptions {
  /**
   * 输出上限的字段名。缺省 `max_tokens`（兼容面最广）；
   * 推理模型只认 `max_completion_tokens`，那种端点显式切过来。
   */
  readonly maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  /**
   * 是否索要流式用量。缺省是。
   *
   * **关掉它，流式下一项用量都拿不到**，于是每次调用都会以「端点未回传用量」失败——
   * 这正是我们要的：静默置零的账单比报错贵得多。个别不认这个字段的端点才关。
   */
  readonly includeUsage?: boolean;
}

type WireImagePart = { readonly type: 'image_url'; readonly image_url: { readonly url: string } };
type WirePart = { readonly type: 'text'; readonly text: string } | WireImagePart;

interface WireMessage {
  readonly reasoning_content?: string;
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content?: string | readonly WirePart[];
  readonly tool_calls?: readonly WireToolCall[];
  readonly tool_call_id?: string;
}

interface WireToolCall {
  readonly id: string;
  readonly type: 'function';
  readonly function: { readonly name: string; readonly arguments: string };
}

/**
 * 工具失败必须在正文里看得出来：只回正文，模型会把一次失败当成正常结果继续往下走。
 *
 * 措辞是「调用未成功」不是「执行失败」：这个前缀拼在**所有**失败结果之前，包括正文
 * 写着「未执行」「无法确认」的那些，而 `22-errors.md` 把「执行了但失败」与「从未执行」
 * 分成两类——前缀说「执行失败」会与正文自相矛盾。
 */
export const ERROR_PREFIX = '[工具调用未成功] ';

function toolCallOf(block: Extract<ModelContentBlock, { kind: 'tool_use' }>): WireToolCall {
  return {
    id: block.callId,
    type: 'function',
    function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
  };
}

function textOf(blocks: readonly ModelContentBlock[]): string {
  return blocks
    .filter((block) => block.kind === 'text')
    .map((block) => (block as { text: string }).text)
    .join('\n');
}

/** 消息里那些取得到字节的图像 `blob` 块 → `image_url` 分片；取不到的丢弃。 */
function imagePartsOf(
  message: ModelMessage,
  media: Readonly<Record<string, InlineMedia>>,
): WireImagePart[] {
  const parts: WireImagePart[] = [];
  for (const block of message.content) {
    const inline = block.kind === 'blob' ? media[block.locator] : undefined;
    if (inline !== undefined && inline.mediaType.startsWith('image/')) {
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${inline.mediaType};base64,${inline.base64}` },
      });
    }
  }
  return parts;
}

/**
 * 一条本包消息 → 零到多条端点消息。
 *
 * 一条消息可能携带多个工具结果，而端点要求**每个结果各占一条 `tool` 消息**；
 * 合并成一条会让第二个结果失去它的 `tool_call_id`，端点直接拒绝整个请求。
 *
 * 工具结果带的图不在这里出：`tool` 消息只收文本，图要等这一批 `tool` 消息排完再以
 * 一条 `user` 消息跟上（见 `buildMessages`），于是只交回给调用方。
 */
function messagesOf(
  message: ModelMessage,
  replayReasoning: boolean,
  media: Readonly<Record<string, InlineMedia>>,
): { readonly wire: readonly WireMessage[]; readonly toolImages: readonly WireImagePart[] } {
  const results = message.content.filter((block) => block.kind === 'tool_result');
  const wire: WireMessage[] = results.map((block) => {
    const result = block as Extract<ModelContentBlock, { kind: 'tool_result' }>;
    return {
      role: 'tool',
      tool_call_id: result.callId,
      content: result.isError === true ? `${ERROR_PREFIX}${result.output}` : result.output,
    };
  });
  const images = imagePartsOf(message, media);
  if (message.role === 'tool') {
    return { wire, toolImages: images };
  }

  const text = textOf(message.content);
  const reasoning =
    replayReasoning && message.role === 'assistant'
      ? message.content
          .filter((block) => block.kind === 'reasoning')
          .map((block) => block.text)
          .join('')
      : '';
  const calls = message.content
    .filter((block) => block.kind === 'tool_use')
    .map((block) => toolCallOf(block as Extract<ModelContentBlock, { kind: 'tool_use' }>));
  const role = message.role === 'system' || message.role === 'assistant' ? message.role : 'user';
  if (role === 'user' && images.length > 0) {
    // 用户消息的图与正文同处一条：正文在前，图按块序跟上。
    const textPart: WirePart[] = text === '' ? [] : [{ type: 'text', text }];
    wire.push({ role, content: [...textPart, ...images] });
    return { wire, toolImages: [] };
  }
  if (text === '' && calls.length === 0 && reasoning === '') {
    // 取不到字节的附件块丢弃；剩下空壳的消息一律丢弃：端点不接受既没内容也没调用的消息。
    return { wire, toolImages: [] };
  }
  wire.push({
    role,
    ...(reasoning !== ''
      ? {
          content: text,
          reasoning_content: reasoning,
        }
      : {}),
    ...(text === '' ? {} : { content: text }),
    ...(calls.length === 0 ? {} : { tool_calls: calls }),
  });
  return { wire, toolImages: [] };
}

/**
 * 整段历史 → 端点消息。工具结果带的图攒着，等连续的 `tool` 消息排完、下一条别的消息
 * 出现之前（或末尾）以一条只含 `image_url` 分片的 `user` 消息发出——插在两条 `tool`
 * 消息之间，端点会因调用与结果不再相邻而拒绝整个请求。
 */
function buildMessages(request: TransportRequest, replayReasoning: boolean): WireMessage[] {
  const media = request.inlineMedia ?? {};
  const out: WireMessage[] = [];
  let pending: WireImagePart[] = [];
  const flush = (): void => {
    if (pending.length > 0) {
      out.push({ role: 'user', content: pending });
      pending = [];
    }
  };
  for (const message of request.messages) {
    const { wire, toolImages } = messagesOf(message, replayReasoning, media);
    if (message.role !== 'tool') {
      flush();
    }
    out.push(...wire);
    pending.push(...toolImages);
  }
  flush();
  return out;
}

function toolsOf(tools: readonly ToolSchema[]): readonly unknown[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description ?? '',
      parameters: tool.schema,
    },
  }));
}

export function buildChatRequest(
  request: TransportRequest,
  options: RequestBuildOptions = {},
): Record<string, unknown> {
  // thinking.type 形状的思考续轮需要保留推理历史，其他映射不追加该扩展字段。
  const replayReasoning = replaysReasoning(request.thinking);
  const messages = buildMessages(request, replayReasoning);
  const tools = request.tools ?? [];
  const maxTokensField = options.maxTokensField ?? 'max_tokens';
  return {
    model: request.model,
    messages,
    stream: request.stream,
    ...(request.stream && options.includeUsage !== false
      ? { stream_options: { include_usage: true } }
      : {}),
    ...(request.maxOutputTokens === undefined ? {} : { [maxTokensField]: request.maxOutputTokens }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.topP === undefined ? {} : { top_p: request.topP }),
    ...thinkingParameters(request.thinking),
    ...(tools.length === 0 ? {} : { tools: toolsOf(tools) }),
  };
}
