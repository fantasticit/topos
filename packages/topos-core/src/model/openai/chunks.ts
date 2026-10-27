import { InlineReasoningSplitter, ReasoningChannels } from './inline-reasoning.js';
/**
 * OpenAI 形状的流式分块 → 本包的 `ModelStreamChunk`（design D3 的形状差异清单）。
 *
 * 归一的活儿全在这一层。四处差异写在这里，因为它们各自决定了下面一段代码的形状：
 *
 *  1. **工具调用是数组，不是内容块**，且**调用标识只在首片出现**——后续分片只带
 *     `index`。传输层必须自己维护 `index → callId` 的映射，否则第二片入参就找不到
 *     它属于哪一次调用。端点也**不发闭合分块**，闭合要由本层在流尾补齐。
 *     标识、名字、入参三者到达的先后毫无保证，因此**一片都不许丢**：名字未到时入参
 *     先攒着，名字始终不来也照样把这次调用交出去（名字留空）。丢掉一次工具调用是
 *     无声的——模型以为自己调了，用户以为它没调过。
 *  2. **推理内容是独立字段**（`reasoning_content`，部分网关叫 `reasoning`），
 *     不是内容块。它必须归入推理频道：混进答案频道，宿主渲染出来的就是模型的草稿。
 *  3. **终止原因是 `finish_reason`**，其中 `length` 必须落到截断状态——
 *     截断的输出往往看起来是完整的，混进「模型主动结束」就再没有第二次机会发现。
 *  4. **用量跨事件合并**，规则见 `usage.ts`。
 *
 * 认不出的分块一律忽略而不是让整条流失败：端点加一个新字段不该把所有运行打挂。
 */
import type { ModelStopReason, ModelStreamChunk } from '../types.js';
import {
  createFillNoticeGate,
  createOnceNoticeGate,
  type FillNoticeGate,
  type OnceNoticeGate,
  type UsageField,
} from '../usage.js';
import { argumentsText } from '../tool-input.js';

import { createUsageMerger, type UsageMergerOptions, type UsageObservation } from './usage.js';

/**
 * `finish_reason` → 本包的终止原因。
 *
 * **表里没有的值不再被当作「缺失」**：那条路会让一次已经答完的调用整轮失败，
 * 而实测兼容端点确实会回 `insufficient_system_resource` 这类值。认不出的一律折成
 * `unknown` 并把原文随分块带走（见 `stopChunkOf`）。
 */
const FINISH_REASONS: Readonly<Record<string, ModelStopReason>> = {
  stop: 'end_turn',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  length: 'max_output_tokens',
  content_filter: 'refusal',
};

/** 推理内容的两种字段名。`reasoning_content` 是多数兼容端点的写法，`reasoning` 是部分网关的。 */
const REASONING_KEYS = ['reasoning_content', 'reasoning'] as const;

export interface ChunkTranslatorOptions extends UsageMergerOptions {
  readonly inlineReasoning?: boolean;
  readonly onUsage?: ((observation: UsageObservation) => void) | undefined;
  /**
   * 补零提醒的闸门。**由传输层持有并跨调用复用**，否则每条流各说一遍同样的话。
   * 不传即本条流自带一个：单独重放一段分块时仍然说得出话，但去重只在这条流之内。
   */
  readonly noticeGate?: FillNoticeGate | undefined;
  /**
   * 「缓存口径是推断的」这条提醒的闸门，归属与 `noticeGate` 一致：
   * 那是关于**端点**的一句话，一个端点说一遍就够了。
   */
  readonly cacheScopeGate?: OnceNoticeGate | undefined;
  /** 每条原始分块的旁路出口，供冒烟录制真实形态。 */
  readonly onRawChunk?: ((raw: unknown) => void) | undefined;
}

export interface ChunkTranslator {
  /** 翻译一条端点分块；认不出来的返回空数组而不是让整条流失败。 */
  translate(raw: unknown): readonly ModelStreamChunk[];
  /** 流结束时补上端点根本不发的东西：工具调用的闭合、终止原因、用量。 */
  tail(): readonly ModelStreamChunk[];
}

/** 正在拼装中的一次工具调用。标识与名字可能分片到达，故都是可变的。 */
interface PendingCall {
  callId: string;
  name: string;
  started: boolean;
  /**
   * 名字到达之前收到的入参分片。
   *
   * 端点先发入参、后发名字（甚至始终不发名字）时，这些字节此前被直接丢掉：
   * 「已开始」为假 → 不发增量 → 名字姗姗来迟时前面几片入参已经没了，
   * 拼出来的 JSON 从中间开始，必然解析失败。攒着才是对的。
   */
  buffered: string;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function textOf(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? value : '';
}

/** 文本类增量：正文、推理、拒答。三者的通道归属不同，但取值方式一样。 */
function textDeltasOf(
  delta: Record<string, unknown>,
  splitter: InlineReasoningSplitter | undefined,
  reasoningChannels: ReasoningChannels,
): readonly ModelStreamChunk[] {
  const chunks: ModelStreamChunk[] = [];
  const reasoning = REASONING_KEYS.map((key) => textOf(delta, key)).find((text) => text !== '');
  reasoningChannels.preferNative(reasoning !== undefined);
  const content = textOf(delta, 'content');
  if (content !== '') {
    const textChunks =
      splitter === undefined
        ? [{ type: 'text_delta' as const, text: content }]
        : splitter.push(content);
    for (const chunk of textChunks) {
      chunks.push(
        ...(chunk.type === 'reasoning_delta'
          ? reasoningChannels.push('inline', chunk.text)
          : [chunk]),
      );
    }
  }
  if (reasoning !== undefined) {
    chunks.push(...reasoningChannels.push('native', reasoning));
  }
  // 拒答文本是模型说给用户听的话，走答案频道；吞掉它，宿主就只看到一次空回复。
  const refusal = textOf(delta, 'refusal');
  if (refusal !== '') {
    chunks.push({ type: 'text_delta', text: refusal });
  }
  return chunks;
}

/**
 * 开一次工具调用：发出起始分块，并把名字到达之前攒下的入参补发出去。
 *
 * 标识为空时自行编一个——**丢掉调用等于模型的请求凭空消失**，而编号至少让这次
 * 调用还能被应答。名字为空串是**如实的**：端点从未说过它叫什么，我们绝不替它猜一个，
 * 猜中一个真实工具名的后果是执行一次模型没请求过的操作。
 */
function beginCall(pending: PendingCall, index: number): readonly ModelStreamChunk[] {
  pending.callId = pending.callId === '' ? `topos-tool-${index}` : pending.callId;
  pending.started = true;
  const chunks: ModelStreamChunk[] = [
    { type: 'tool_call_start', callId: pending.callId, name: pending.name },
  ];
  if (pending.buffered !== '') {
    chunks.push({
      type: 'tool_call_input_delta',
      callId: pending.callId,
      partialJson: pending.buffered,
    });
    pending.buffered = '';
  }
  return chunks;
}

/**
 * 一次工具调用分片。
 *
 * 标识只在首片出现，因此这里按 `index` 找回它；名字未到之前入参先攒着
 * （见 `PendingCall.buffered`），而不是丢掉。
 */
function onToolCall(calls: Map<number, PendingCall>, raw: unknown): readonly ModelStreamChunk[] {
  const call = recordOf(raw);
  const index = typeof call.index === 'number' ? call.index : 0;
  const fn = recordOf(call.function);
  const pending = calls.get(index) ?? { callId: '', name: '', started: false, buffered: '' };
  calls.set(index, pending);
  if (typeof call.id === 'string' && call.id !== '') {
    pending.callId = call.id;
  }
  const name = textOf(fn, 'name');
  if (name !== '') {
    pending.name = name;
  }
  const chunks: ModelStreamChunk[] = [];
  if (!pending.started && pending.name !== '') {
    chunks.push(...beginCall(pending, index));
  }
  const args = argumentsText(fn.arguments);
  if (args === '') {
    return chunks;
  }
  if (pending.started) {
    chunks.push({ type: 'tool_call_input_delta', callId: pending.callId, partialJson: args });
  } else {
    pending.buffered += args;
  }
  return chunks;
}

/**
 * 流尾补齐每一次工具调用的闭合分块——端点根本不发它们。
 *
 * 按序号升序，顺序即模型发起调用的顺序。**分片始终没带名字的调用照样交出去**，
 * 名字留空：此前它停在"未开始"上原地消失，既不报错也不执行——模型以为自己调了、
 * 用户以为它没调过。静默丢弃一次工具调用比报错危险得多。交出去之后，循环会按
 * 「调用本身不合法」把「这次调用没有名称」回灌给模型让它重发（见 `loop/pipeline.ts`
 * 的 `unnamedTool`），而那条路本来就一直都在。
 */
function closeCalls(calls: Map<number, PendingCall>): readonly ModelStreamChunk[] {
  const chunks: ModelStreamChunk[] = [];
  for (const [index, pending] of [...calls.entries()].sort(([left], [right]) => left - right)) {
    if (!pending.started) {
      chunks.push(...beginCall(pending, index));
    }
    chunks.push({ type: 'tool_call_end', callId: pending.callId });
  }
  return chunks;
}

export function createChunkTranslator(options: ChunkTranslatorOptions = {}): ChunkTranslator {
  const calls = new Map<number, PendingCall>();
  const reasoningChannels = new ReasoningChannels();
  const splitter = options.inlineReasoning === true ? new InlineReasoningSplitter() : undefined;
  const usage = createUsageMerger(options);
  const noticeGate = options.noticeGate ?? createFillNoticeGate();
  const cacheScopeGate = options.cacheScopeGate ?? createOnceNoticeGate();
  let messageStarted = false;
  let finishReason: string | undefined;

  return {
    translate(raw: unknown): readonly ModelStreamChunk[] {
      options.onRawChunk?.(raw);
      const chunk = recordOf(raw);
      const chunks: ModelStreamChunk[] = [];
      if (!messageStarted) {
        messageStarted = true;
        const id = chunk.id;
        chunks.push({
          type: 'message_start',
          ...(typeof id === 'string' ? { messageId: id } : {}),
        });
      }
      if (chunk.usage !== undefined && chunk.usage !== null) {
        usage.merge(chunk.usage);
      }
      const choice = recordOf(Array.isArray(chunk.choices) ? chunk.choices[0] : undefined);
      if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') {
        finishReason = choice.finish_reason;
      }
      const delta = recordOf(choice.delta);
      chunks.push(...textDeltasOf(delta, splitter, reasoningChannels));
      for (const call of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
        chunks.push(...onToolCall(calls, call));
      }
      return chunks;
    },

    tail(): readonly ModelStreamChunk[] {
      const trailing = (splitter?.finish() ?? []).flatMap((chunk) =>
        chunk.type === 'reasoning_delta' ? reasoningChannels.push('inline', chunk.text) : [chunk],
      );
      const chunks: ModelStreamChunk[] = [
        ...trailing,
        ...reasoningChannels.tail(),
        ...closeCalls(calls),
      ];
      // `calls.size > 0` 就是「这条流交出过工具调用」：没名字的也在其中（见 `closeCalls`），
      // 因此它与终止原因的判定看到的是同一件事实。
      const stop = stopChunkOf(finishReason, calls.size > 0);
      if (stop !== undefined) {
        chunks.push(stop);
      }
      const observed = usage.observe();
      options.onUsage?.(observed);
      // 补零本身如实进 `observed.filled`（遥测那一路）；这里挑出的只是"该说的话"，
      // 说过一次就不再重复——一句每轮都刷的提醒与没有提醒同效。
      const notice = noticeGate.take(observed.filled);
      // 推断口径这件事同样如实进 `observed`（遥测那一路），这里挑的只是"该说的话"。
      const scopeNotice = observed.cacheScopeInferred === true && cacheScopeGate.take();
      chunks.push({
        type: 'usage',
        usage: observed.usage,
        ...(notice.length === 0 ? {} : { fillNotice: notice }),
        ...(scopeNotice ? { cacheScopeNotice: true as const } : {}),
      });
      return chunks;
    },
  };
}

/**
 * 终止原因的判定，含一条防御性修正与一条兜底。
 *
 * 实测有兼容端点在发出工具调用后仍回 `finish_reason: "stop"`。照字面记成「模型主动
 * 结束」，那几次调用就被静默丢弃——模型在等结果，循环却收摊了。因此**只把 `stop`
 * 升格为 `tool_use`**，`length` 不动：截断的入参本来就不该被执行，让它落到截断状态
 * 才是对的。
 *
 * 反向的那次修正同样必要：端点说 `tool_calls`（或 `function_call`）**却一片工具调用
 * 都没发**时，那个值解释不了这次响应，因此**折成 `unknown` 并原样留痕**。照字面记成
 * `tool_use` 会让循环去等一批根本不存在的工具结果，一次已经产出正文的调用就此判负；
 * 留痕留的是端点亲口说的 `tool_calls`，而不是本端的词汇 `tool_use`——
 * 排查时唯一能回答「到底收到了什么」的就是它。
 *
 * 兜底是**认不出的值折成 `unknown` 并带上原文**，而不是不发分块。不发的后果是
 * 客户端按「端点没给终止原因」报错，于是一次**已经答完**的调用整轮失败；
 * 而猜成 `end_turn` 更糟。第三条路才对：如实说「它说了，我不认识」，原文一并交出去。
 *
 * **端点什么都没说仍返回 `undefined`**——那是另一回事（`MODEL_STOP_REASON_MISSING`），
 * 空串同理：从一个空字符串里读不出任何事实，把它记成"未知原因"是在无中生有。
 */
function stopChunkOf(
  finishReason: string | undefined,
  sawToolCall: boolean,
): ModelStreamChunk | undefined {
  if (finishReason === undefined || finishReason === '') {
    return undefined;
  }
  const mapped = FINISH_REASONS[finishReason];
  if (mapped === undefined) {
    return { type: 'stop', reason: 'unknown', rawReason: finishReason };
  }
  const reason = mapped === 'end_turn' && sawToolCall ? 'tool_use' : mapped;
  if (reason === 'tool_use' && !sawToolCall) {
    return { type: 'stop', reason: 'unknown', rawReason: finishReason };
  }
  return { type: 'stop', reason };
}

/** 重放一串分块。不联网，供录制回归与单测用。 */
export function* translateChunks(
  raws: Iterable<unknown>,
  options: ChunkTranslatorOptions = {},
): Generator<ModelStreamChunk> {
  const translator = createChunkTranslator(options);
  for (const raw of raws) {
    yield* translator.translate(raw);
  }
  yield* translator.tail();
}

export type { UsageField, UsageObservation };
