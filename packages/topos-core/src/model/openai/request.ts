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
import type { ToolSchema, TransportRequest } from '../types.js';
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

interface WireMessage {
  readonly reasoning_content?: string;
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content?: string;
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
const ERROR_PREFIX = '[工具调用未成功] ';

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

/**
 * 一条本包消息 → 零到多条端点消息。
 *
 * 一条消息可能携带多个工具结果，而端点要求**每个结果各占一条 `tool` 消息**；
 * 合并成一条会让第二个结果失去它的 `tool_call_id`，端点直接拒绝整个请求。
 */
function messagesOf(message: ModelMessage, replayReasoning: boolean): readonly WireMessage[] {
  const results = message.content.filter((block) => block.kind === 'tool_result');
  const wire: WireMessage[] = results.map((block) => {
    const result = block as Extract<ModelContentBlock, { kind: 'tool_result' }>;
    return {
      role: 'tool',
      tool_call_id: result.callId,
      content: result.isError === true ? `${ERROR_PREFIX}${result.output}` : result.output,
    };
  });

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
  if (text === '' && calls.length === 0 && reasoning === '') {
    // 附件块要先取回内容才能发出去，那是宿主的事；本传输层不碰对象库。
    // 剩下空壳的消息一律丢弃：端点不接受既没内容也没调用的消息。
    return wire;
  }
  const role = message.role === 'system' || message.role === 'assistant' ? message.role : 'user';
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
  return wire;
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
  const messages = request.messages.flatMap((message) => messagesOf(message, replayReasoning));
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
