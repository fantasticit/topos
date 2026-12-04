/**
 * 流式分块的解析与增量交付（design D2）。
 *
 * 两件事在这里各占一半：
 *
 *  1. **解析**：把归一后的分块拼回一次完整的调用结果，并在收尾时校验完整性
 *     （未闭合的工具调用、拼不成 JSON 的入参、自相矛盾的终止原因一律报错）。
 *  2. **交付**：文本与思考增量边收边发给宿主。这一步带一个**跨尝试的水位**——
 *     流在中途断开后重试，模型会从头再生成一遍，若不去重，宿主会看到重复的半句话。
 *     水位记在 `DeliveryTracker` 里，由调用方（`client.ts`）在一次调用的多次尝试间复用。
 */
import type { MessageChannel, MessageDeltaEvent } from '../protocol/events.js';
import type { ToolCallRecord } from '../session/types.js';

import { createRepetitionGuard, type RepetitionLoop } from './degenerate.js';
import { finalizeResult } from './result.js';
import { parseToolInput } from './tool-input.js';
import {
  ModelError,
  type ModelCallResult,
  type ModelEventSink,
  type ModelStopReason,
  type ModelStreamChunk,
  type ModelUsage,
  type ReasoningReplay,
  type UsageField,
} from './types.js';

/**
 * 已交付给宿主的增量水位。
 *
 * 语义是「本通道上宿主已经看见的那段文本」。重试后的新流从头累积，
 * 只有超出水位的部分才会被交付出去。
 */
export interface DeliveryTracker {
  /** 传入本通道到目前为止的累积文本，返回其中尚未交付的部分。 */
  undelivered(channel: MessageChannel, cumulative: string): string;
  deliveredLength(channel: MessageChannel): number;
  /**
   * 重试后的内容与已交付的内容对不上（模型重新生成出了不同的话）。
   *
   * 已经发出去的增量收不回来，因此这里**不重发**、只如实标记：宿主据此知道
   * 这条消息的前半段与后半段可能不连贯，比悄悄拼出一段谁也没说过的话要好。
   */
  readonly diverged: boolean;
}

export function createDeliveryTracker(): DeliveryTracker {
  const delivered = new Map<MessageChannel, string>();
  let diverged = false;

  return {
    undelivered(channel: MessageChannel, cumulative: string): string {
      const seen = delivered.get(channel) ?? '';
      if (cumulative.startsWith(seen)) {
        delivered.set(channel, cumulative);
        return cumulative.slice(seen.length);
      }
      diverged = true;
      if (cumulative.length <= seen.length) {
        return '';
      }
      delivered.set(channel, cumulative);
      return cumulative.slice(seen.length);
    },
    deliveredLength: (channel) => (delivered.get(channel) ?? '').length,
    get diverged(): boolean {
      return diverged;
    },
  };
}

export interface StreamReaderOptions {
  readonly events?: ModelEventSink | undefined;
  /** 跨尝试复用同一个水位；不传则每次都从零交付。 */
  readonly delivery?: DeliveryTracker | undefined;
  /** 覆盖端点给的消息标识——重试后沿用第一条，宿主才不会渲染成两条消息。 */
  readonly messageId?: string | undefined;
  /**
   * 消息标识一到手就回调。
   *
   * 不能等结果返回再取：流在中途断开时**根本没有结果**，而那正是需要把标识记下来、
   * 好让重试后的增量继续挂在同一条消息上的场合。
   */
  readonly onMessageStart?: ((messageId: string | undefined) => void) | undefined;
  /**
   * 传输层补零后要对宿主说的那几项（`ModelStreamChunk` 的 `fillNotice`）。
   *
   * 只**转达**、不判断：说不说、说几次由传输层的闸门决定（见 `usage.ts`），
   * 这里再加一层过滤只会让两处各记一半状态。
   */
  readonly onFillNotice?: ((fields: readonly UsageField[]) => void) | undefined;
  /**
   * 传输层推断了缓存口径、且该说一声时的出口（`ModelStreamChunk` 的 `cacheScopeNotice`）。
   *
   * 与 `onFillNotice` 一样**只转达、不判断**；带上本次用量是因为「命中量比输入量还大」
   * 这两个数就是判断口径的全部证据，措辞交给收到它的人拼。
   */
  readonly onCacheScopeNotice?: ((usage: ModelUsage) => void) | undefined;
}

/** 正在拼装中的工具调用：入参以分片 JSON 到达，闭合时才解析。 */
interface PendingToolCall {
  readonly name: string;
  json: string;
}

interface ReaderState {
  messageId: string | undefined;
  text: string;
  reasoning: string;
  stopReason: ModelStopReason | undefined;
  /** 端点原样回的终止原因；`reason` 表达不完它时才有值（见 `ModelStreamChunk`）。 */
  rawStopReason: string | undefined;
  usage: ModelUsage | undefined;
  reasoningReplay: ReasoningReplay | undefined;
  readonly pending: Map<string, PendingToolCall>;
  readonly toolCalls: ToolCallRecord[];
}

function deltaEvent(
  channel: MessageChannel,
  text: string,
  messageId: string | undefined,
): MessageDeltaEvent {
  return messageId === undefined
    ? { type: 'message.delta', channel, text }
    : { type: 'message.delta', channel, text, messageId };
}

function closeToolCall(state: ReaderState, callId: string): void {
  const pending = state.pending.get(callId);
  if (pending === undefined) {
    throw new ModelError(
      'MODEL_MALFORMED_STREAM',
      `流里出现了未开始就结束的工具调用（${callId}）：分块序列不完整。`,
    );
  }
  state.pending.delete(callId);
  if (pending.json.trim() === '') {
    state.toolCalls.push({ callId, name: pending.name });
    return;
  }
  const parsed = parseToolInput(pending.json);
  if (parsed.ok) {
    state.toolCalls.push({ callId, name: pending.name, input: parsed.value });
  } else {
    // 半截入参**绝不交给工具执行**，但也绝不因此终止整次运行。
    //
    // 流式截断导致入参残缺是常见情形，而工具执行失败本来就有一整套回灌机制：
    // 把「你给的入参不是合法 JSON」当作工具结果丢回去，模型重发一次就好。
    // 此前这里抛异常，那条现成的路一次都没被走到——一次半截 JSON 就能打挂整轮运行。
    //
    // 不带 `input` 字段是刻意的：一个解析不出来的入参没有任何合法取值，
    // 留个空对象会让下游以为模型真的传了 `{}`。原文另存 `malformedInput`，
    // 由 `loop/pipeline.ts` 拒绝执行并把它摘录进回灌给模型的那条结果里。
    state.toolCalls.push({ callId, name: pending.name, malformedInput: pending.json });
  }
}

function appendToolInput(state: ReaderState, callId: string, partialJson: string): void {
  const pending = state.pending.get(callId);
  if (pending === undefined) {
    throw new ModelError(
      'MODEL_MALFORMED_STREAM',
      `入参增量指向未开始的工具调用（${callId}）：不凭空建一个调用，宁可让本次响应失败。`,
    );
  }
  pending.json += partialJson;
}

/**
 * 每收到多少字节的入参报一次。
 *
 * **按字节窗而不是时间窗**：不引时钟，于是同一条流跑两遍发出的事件逐条相同，
 * 重放与用例都不必跟一个抖动的数字较劲。4KB 的量级下，一个几万字符的文件
 * 会报十几次——足够看出在推进，又不会把渲染刷爆。
 */
export const TOOL_INPUT_REPORT_BYTES = 4_096;

/**
 * 报一次「模型正在生成这次调用的入参」。
 *
 * **只报字节数，不报正文**：入参可能是密钥，也可能是几万字符的文件内容，
 * 把它推给每一个宿主是另一个问题。
 */
function reportPending(
  state: ReaderState,
  callId: string,
  events: ModelEventSink | undefined,
): void {
  const pending = state.pending.get(callId);
  if (pending === undefined || events === undefined) {
    return;
  }
  /*
   * **字节数就是字节数。** 协议次版本 11 的字段说明写的是"已收到的入参字节数"，
   * 而 `String.length` 是 UTF-16 码元数——一段中文入参会被低估约三分之二，
   * 界面上"接收入参 12 B"对应的其实是三十多个字节。
   */
  events({
    type: 'tool.pending',
    callId,
    name: pending.name,
    bytes: Buffer.byteLength(pending.json, 'utf8'),
  });
}

/**
 * 认出循环时抛的错。**抛在 `for await` 里面**是关键：迭代器随之被 `return()`，
 * 传输层的 SDK 借此中止那条 HTTP 请求——否则端点会在后台接着把循环吐完，
 * 白占一个连接、白算一份输出用量。
 */
function degenerateOutput(channel: MessageChannel, loop: RepetitionLoop): ModelError {
  const where = channel === 'reasoning' ? '思考过程' : '回复正文';
  return new ModelError(
    'MODEL_DEGENERATE_OUTPUT',
    `模型的${where}陷入重复：同一段 ${String(loop.period)} 个字符的内容连续出现了 ` +
      `${String(loop.repeats)} 次，本次生成已中止。这是模型在当前对话上的输出退化，` +
      '与所做的操作无关。可以重新发送这条消息；若反复出现，请在「设置 → 模型」中换用其他模型。',
    { category: 'degenerate-output', retryable: true },
  );
}

/** 用量分块：记下用量，并把传输层要说的两句提醒原样转达（说不说由传输层的闸门决定）。 */
function takeUsage(
  state: ReaderState,
  chunk: Extract<ModelStreamChunk, { type: 'usage' }>,
  options: StreamReaderOptions,
): void {
  state.usage = chunk.usage;
  if (chunk.fillNotice !== undefined && chunk.fillNotice.length > 0) {
    options.onFillNotice?.(chunk.fillNotice);
  }
  if (chunk.cacheScopeNotice === true) {
    options.onCacheScopeNotice?.(chunk.usage);
  }
}

/**
 * 消费一条分块流，返回校验过的调用结果。
 *
 * 传输层抛出的错误**原样向上传播**，不在这里分类——分级是 `retry.ts` 的职责，
 * 在这里包一层只会把下层的结构化错误埋掉。
 */
export async function readModelStream(
  chunks: AsyncIterable<ModelStreamChunk>,
  options: StreamReaderOptions = {},
): Promise<ModelCallResult> {
  const tracker = options.delivery ?? createDeliveryTracker();
  const state: ReaderState = {
    messageId: options.messageId,
    text: '',
    reasoning: '',
    stopReason: undefined,
    rawStopReason: undefined,
    usage: undefined,
    reasoningReplay: undefined,
    pending: new Map(),
    toolCalls: [],
  };

  const guard = createRepetitionGuard();
  const deliver = (channel: MessageChannel, cumulative: string): void => {
    const loop = guard.check(channel, cumulative);
    if (loop !== undefined) {
      throw degenerateOutput(channel, loop);
    }
    const part = tracker.undelivered(channel, cumulative);
    if (part !== '' && options.events !== undefined) {
      options.events(deltaEvent(channel, part, options.messageId ?? state.messageId));
    }
  };

  // 每个调用**上一次报到了多少字节**。节流在发送侧做（与 `tool.progress` 同规矩）：
  // 入参分块的频率能到每秒数百，协议既不合并也不丢弃。
  const reported = new Map<string, number>();

  for await (const chunk of chunks) {
    switch (chunk.type) {
      case 'message_start':
        state.messageId = options.messageId ?? chunk.messageId;
        options.onMessageStart?.(state.messageId);
        break;
      case 'text_delta':
        state.text += chunk.text;
        deliver('answer', state.text);
        break;
      case 'reasoning_delta':
        state.reasoning += chunk.text;
        deliver('reasoning', state.reasoning);
        break;
      case 'tool_call_start':
        state.pending.set(chunk.callId, { name: chunk.name, json: '' });
        // **立刻报一次**：模型接下来可能花几分钟生成这次调用的入参，而在那之前
        // 界面上一个字节都没有——用户看到的只有一个跳动的计时。先报出"要调哪个工具"，
        // 「它在写一个大文件」与「端点挂了」才分得开。
        reportPending(state, chunk.callId, options.events);
        reported.set(chunk.callId, 0);
        break;
      case 'tool_call_input_delta': {
        appendToolInput(state, chunk.callId, chunk.partialJson);
        const size = state.pending.get(chunk.callId)?.json.length ?? 0;
        const last = reported.get(chunk.callId) ?? 0;
        if (size - last >= TOOL_INPUT_REPORT_BYTES) {
          reported.set(chunk.callId, size);
          reportPending(state, chunk.callId, options.events);
        }
        break;
      }
      case 'tool_call_end':
        closeToolCall(state, chunk.callId);
        break;
      case 'stop':
        state.stopReason = chunk.reason;
        state.rawStopReason = chunk.rawReason;
        break;
      case 'usage':
        takeUsage(state, chunk, options);
        break;
      case 'reasoning_replay':
        state.reasoningReplay = chunk.replay;
        break;
      case 'unknown':
        // 逃生舱：认不出的块被忽略。端点加一个新块类型不该把所有运行打挂。
        break;
    }
  }

  if (state.pending.size > 0) {
    throw new ModelError(
      'MODEL_MALFORMED_STREAM',
      `流结束时仍有未闭合的工具调用（${[...state.pending.keys()].join('、')}）：响应被截断了。`,
    );
  }
  return finalizeResult(state);
}
