/**
 * 结果校验、用量汇总与终止原因判定（design D9）。
 *
 * 本文件只做一件事：**把"端点说了什么"变成"我们敢据以计费和判分的事实"**。
 * 两处不肯让步：
 *
 *  - **用量缺失是错误，不是零**。置零的用量看起来像一次免费调用，它不会报警、
 *    不会被发现，只会让成本归因整体作废。
 *  - **「达到最大轮数」与「模型主动结束」必须分开**。后者是完成，前者是伪成功；
 *    评测据此判负（见 `topos-baseline-eval`）。把二者合并成 `ok` 是最贵的一类静默错误。
 */
import type { RunStatus, Usage } from '../protocol/events.js';
import type { ToolCallRecord } from '../session/types.js';

import {
  MODEL_USAGE_FIELDS,
  ModelError,
  isModelStopReason,
  type ModelCallResult,
  type ModelStopReason,
  type ModelUsage,
  type ReasoningReplay,
} from './types.js';

/** 计数必须是非负整数：小数与负数只可能来自解析错误，接受它们等于把错误摊进账单。 */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 把端点回传的用量校验成四项俱全的事实。
 *
 * 缺一项就整体拒绝，而不是"补零后继续"：三项对齐、一项归零的账单最难查——
 * 它既不像错误也不像正确，只会让某一类成本长期消失。
 */
export function parseUsage(value: unknown): ModelUsage {
  if (typeof value !== 'object' || value === null) {
    throw new ModelError(
      'MODEL_USAGE_MISSING',
      '端点未回传用量。每次调用必须给出输入/输出/缓存读/缓存写四项，缺失时报错而非静默置零。',
    );
  }
  const record = value as Record<string, unknown>;
  const missing = MODEL_USAGE_FIELDS.filter((field) => !isCount(record[field]));
  if (missing.length > 0) {
    throw new ModelError(
      'MODEL_USAGE_MISSING',
      `端点回传的用量不完整或不合法（${missing.join('、')}）：四项都必须是非负整数。`,
    );
  }
  return {
    inputTokens: record.inputTokens as number,
    outputTokens: record.outputTokens as number,
    cacheReadTokens: record.cacheReadTokens as number,
    cacheWriteTokens: record.cacheWriteTokens as number,
  };
}

/**
 * 把一次调用的用量累加进运行级累加器。
 *
 * **不动 `wallMs`**：墙上时间是运行的属性而不是某次调用的属性，由循环层在收尾时填。
 * 本层去加会得到"各次调用耗时之和"，那与运行实际耗时是两个数。
 */
export function accumulateUsage(total: Usage, call: ModelUsage): void {
  total.inputTokens += call.inputTokens;
  total.outputTokens += call.outputTokens;
  total.cacheReadTokens += call.cacheReadTokens;
  total.cacheWriteTokens += call.cacheWriteTokens;
  total.turns += 1;
}

export interface ResultDraft {
  readonly messageId?: string | undefined;
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly stopReason?: ModelStopReason | undefined;
  /**
   * 端点原样回的终止原因；`stopReason === 'unknown'` 时必须给出。
   *
   * 传输层把一个自相矛盾的收尾原样交上来时也该带上它（见 `unknownIfContradictory`）：
   * 那次收尾同样会落到 `unknown`，而留痕留端点亲口说的那个词才有排查价值。
   */
  readonly rawStopReason?: string | undefined;
  readonly usage?: unknown;
  readonly reasoningReplay?: ReasoningReplay | undefined;
}

/**
 * 流式与非流式两条路共用的收尾校验——两条路不能有两套判定标准。
 *
 * 「终止原因缺失」与「终止原因认不出」在这里被**刻意分开**：前者是端点连一个字都没说，
 * 那次响应本身就可疑，仍然报错；后者由传输层折成 `'unknown'` 并带上原文，
 * 一路走到运行终态 `unknown_stop`——**一次已经答完的调用不该死在收尾判定上**。
 *
 * 「说有工具调用却一个都没给」归入后者，理由见 `unknownIfContradictory`。
 */
export function finalizeResult(draft: ResultDraft): ModelCallResult {
  if (!isModelStopReason(draft.stopReason)) {
    throw new ModelError(
      'MODEL_STOP_REASON_MISSING',
      '端点未回传终止原因。缺失时不得猜成「模型主动结束」——那会把截断与未完成伪装成完成。',
    );
  }
  return {
    messageId: draft.messageId,
    text: draft.text,
    reasoning: draft.reasoning,
    toolCalls: draft.toolCalls,
    ...unknownIfContradictory(draft.stopReason, draft),
    usage: parseUsage(draft.usage),
    ...(draft.reasoningReplay === undefined ? {} : { reasoningReplay: draft.reasoningReplay }),
  };
}

/**
 * 终止原因是 `tool_use` 却一个工具调用都没有——**这次收尾我们无从解释**。
 *
 * 曾经在这里抛 `MODEL_MALFORMED_STREAM`，于是一次**已经产出正文**的调用整轮失败，
 * 而实测走自带传输层零改动即可复现：端点回 `finish_reason: "tool_calls"` 却没发出
 * 任何工具调用增量。文本已经答完，死因却是收尾判定——与「终止原因认不出」同一形态。
 *
 * 三条路里只有折成 `unknown` 是对的：
 *
 *  - 判 `tool_use` 会让循环去等一批根本不存在的工具结果（`unfinished_tools`，仍是失败）；
 *  - 判 `end_turn` 是**伪装成完成**：模型很可能本想调工具，那半截意图就此消失；
 *  - 折成 `unknown` 则如实说「它表了态，但这个态解释不了这次响应」，运行落到
 *    `unknown_stop`，正文保留，原文留痕。
 *
 * `rawStopReason` **优先用传输层带上来的原文**（自带传输层会把 `tool_calls` 原样带来），
 * 没有才退到 `'tool_use'`——那已经是本端的词汇，只能算下策，但总比一个空字段强。
 */
function unknownIfContradictory(
  stopReason: ModelStopReason,
  draft: ResultDraft,
): { stopReason: ModelStopReason; rawStopReason: string | undefined } {
  if (stopReason === 'tool_use' && draft.toolCalls.length === 0) {
    return { stopReason: 'unknown', rawStopReason: draft.rawStopReason ?? 'tool_use' };
  }
  return { stopReason, rawStopReason: draft.rawStopReason };
}

/** 运行终止原因：模型侧原因 + 只有循环才知道的三种。 */
export const RUN_STOP_REASONS = [
  'end_turn',
  'tool_use',
  'max_output_tokens',
  'stop_sequence',
  'refusal',
  'unknown',
  'unfinished_tools',
  'max_turns',
  'interrupted',
  'error',
] as const;
export type RunStopReason = (typeof RUN_STOP_REASONS)[number];

export interface RunStopInput {
  /** 最后一次模型调用的终止原因；一次都没调成功时缺省。 */
  readonly stopReason?: ModelStopReason | undefined;
  readonly turnsUsed: number;
  readonly maxTurns: number;
  readonly interrupted?: boolean;
  readonly failed?: boolean;
}

export interface RunStop {
  readonly status: RunStatus;
  readonly reason: RunStopReason;
}

/**
 * 判定一次运行的结局。
 *
 * 关键分支只有一处：**模型还想继续（还欠工具，或压根没说完）而我们不让它继续**——
 * 若此时轮次预算已耗尽，那就是 `max_turns`，一种**伪成功**。它必须与 `ok` 分开，
 * 否则调用方会把"没做完"当"做完了"。
 *
 * 反过来，恰好在最后一轮自己收尾的运行是**真的完成**：预算用完不等于没做完。
 */
export function resolveRunStop(input: RunStopInput): RunStop {
  if (input.failed === true) {
    return { status: 'error', reason: 'error' };
  }
  if (input.interrupted === true) {
    return { status: 'interrupted', reason: 'interrupted' };
  }
  if (
    input.stopReason === 'end_turn' ||
    input.stopReason === 'stop_sequence' ||
    input.stopReason === 'refusal'
  ) {
    return { status: 'ok', reason: input.stopReason };
  }
  // 截断自成一态：不是完成（答案只有半截），也不是出错（这一次本可以续写）。
  // 归进任何一边都会让下游做出错误处置，见 `RUN_STATUSES` 对 `truncated` 的说明。
  if (input.stopReason === 'max_output_tokens') {
    return { status: 'truncated', reason: 'max_output_tokens' };
  }
  // 端点给了终止原因，只是本端不认识它。**这不是「缺失」**：模型确实答完了话。
  // 判成 error 会让一次已经完成的运行整轮失败（用户真机上每一句都报错），
  // 判成 ok 又会把「输出被截断」伪装成「完成」。两边都错，只能自成一态；
  // 严格性落在如实报告收到了什么（`rawStopReason` 留痕）上，而不是拒绝继续。
  if (input.stopReason === 'unknown') {
    return { status: 'unknown_stop', reason: 'unknown' };
  }
  if (input.turnsUsed >= input.maxTurns) {
    return { status: 'max_turns', reason: 'max_turns' };
  }
  return {
    status: 'error',
    reason: input.stopReason === 'tool_use' ? 'unfinished_tools' : 'error',
  };
}
