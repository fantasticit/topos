/**
 * 一步：一次模型请求 + 它调用的工具（design D1）。
 *
 * 三件事在这里是**不可协商**的：
 *
 *  1. **模型历史严格由日志投影。** 请求的 `messages` 只能来自
 *     `assembler.assemble()`，它内部重新读盘投影并跑「模型可见即已记录」的校验。
 *     本文件没有任何一处往 `messages` 里拼东西——真要注入内容，先把它写成会话事件。
 *  2. **降级要留痕。** 流式降级、缓存降级由客户端如实回报，这里把它们写进会话日志；
 *     遥测那一半客户端已经发过了（design D2 要求两边都有）。
 *  3. **工具失败按三类分流。** 三类的处置必须不同，否则 fail-closed 会退化成
 *     模型收到错误后原地重试（见 `failure.ts` 的说明）。
 */
import { isModelError, type ModelCallResult, type ModelDegradation } from '../model/types.js';
import type { SessionEvent, ToolCallRecord } from '../session/types.js';

import { countsAgainstBudget, isFatalFailure } from './failure.js';
import { trimHistory } from './history.js';
import { dispatchToolCalls } from './pipeline.js';
import { isAborted, kindOf, note, toposErrorOf, type RunState } from './state.js';
import {
  DEGRADATION_NOTICE_CODES,
  UNKNOWN_STOP_NOTICE_CODE,
  type ToolCallOutcome,
} from './types.js';

export interface StepResult {
  /** 模型还欠着工具结果，同一轮次内应当继续下一步。 */
  readonly owesTools: boolean;
  /** 本次运行必须停下（模型调用失败、工具根本没能执行、失败预算耗尽或被中止）。 */
  readonly halted: boolean;
}

const STOPPED: StepResult = { owesTools: false, halted: true };

/**
 * 工具结果回给模型的形态：一条 `tool.result` 会话事件，随后由投影变成模型消息。
 *
 * 溢出的定位符与完整内容大小**必须落进结构化字段**：正文里那句 `locator=…` 是给
 * 模型看的自由文本，靠解析它来枚举「本会话产生过哪些对象」，等于把回读的白名单
 * 拴在一段措辞上——改一次文案当场失效，且不会有任何东西报错。
 *
 * 两个字段都用「有才写」的形态而不是写 `undefined`：日志要逐字可重建，而
 * `undefined` 会在 JSON 序列化时被悄悄吃掉，重放回来的事件形状与写进去的不一致。
 */
function resultEventOf(outcome: ToolCallOutcome): SessionEvent {
  const { locator, bytes } = outcome.result;
  return {
    type: 'tool.result',
    callId: outcome.callId,
    name: outcome.name,
    output: outcome.result.output,
    isError: !outcome.result.ok,
    ...(locator === undefined ? {} : { locator }),
    ...(bytes === undefined ? {} : { bytes }),
  };
}

/**
 * 按三类分流（design D3）。
 *
 * 注意顺序：**先把结果全部写进日志，再判断要不要终止**。反过来的话，
 * 那次让运行停下的工具调用就不会出现在历史里，而它恰恰是排障时最想看的一条。
 */
async function triage(state: RunState, outcomes: readonly ToolCallOutcome[]): Promise<boolean> {
  await state.options.log.append(outcomes.map(resultEventOf));
  state.toolOutcomes.push(...outcomes);

  const impossible = outcomes.find((outcome) => isFatalFailure(outcome.failure));
  if (impossible !== undefined) {
    // 「命令从未执行」——把它当普通失败丢回给模型，模型只会原地重试同一条命令，
    // 而每一次都同样不可用。这里必须终止，重试没有任何意义。
    state.failure = {
      code: 'TOOL_EXECUTION_IMPOSSIBLE',
      message:
        `工具 ${impossible.name} 的调用 ${impossible.callId} 根本没有执行` +
        `（${impossible.result.code ?? '未分类'}）。这类失败重试无意义，本次运行到此为止。`,
      retryable: false,
    };
    return true;
  }

  state.toolFailures += outcomes.filter((outcome) => countsAgainstBudget(outcome.failure)).length;
  if (state.toolFailures >= state.maxToolFailures) {
    state.failure = {
      code: 'TOOL_FAILURE_BUDGET_EXHAUSTED',
      message:
        `已累计 ${state.toolFailures} 次「执行了但失败」的工具调用，达到本次运行的上限 ` +
        `${state.maxToolFailures}。继续重复同一条路的收益已经趋近于零。`,
      retryable: false,
    };
    return true;
  }
  return false;
}

/**
 * 文本段收尾（协议增补一）。
 *
 * **收尾点就是"模型请求返回"这一刻**，不是"下一个工具开始"、更不是"运行收尾"：
 * 一次请求的文本在结果返回之后不会再增长，此时说它结束是确定的事实，而后两者
 * 都要求"再等一件别的事发生"，那件事可能永远不来（模型说完就收摊时没有下一个工具）。
 *
 * 由循环层发而不是模型客户端发：客户端只认识"一次调用"，认不出这次调用之后
 * 循环还会不会接着说话；而**段的边界是循环的概念**。
 *
 * 空文本不发：空段没有呈现价值，多发一条只是噪声。
 *
 * **请求失败或被中止时不发**：那时压根没有"结果"，也就无从说某一段收尾了。
 * 半途而废的段由 `run.finished` 兜底清空——这是全流程唯一仍要等后续事件的角落，
 * 而它天然是终点，等不到"下一件事"的风险不存在。
 */
function endTextSegments(state: RunState, result: ModelCallResult): void {
  const emit = state.options.events;
  if (emit === undefined) {
    return;
  }
  const messageId = result.messageId;
  for (const [channel, text] of [
    ['answer', result.text],
    ['reasoning', result.reasoning],
  ] as const) {
    if (text === '') {
      continue;
    }
    try {
      emit(
        messageId === undefined
          ? { type: 'message.end', channel }
          : { type: 'message.end', channel, messageId },
      );
    } catch {
      // 与 `run.ts` 的 `guardedSink` 同一条规矩：观察性事件的出口抛错，
      // 不该把一次本来跑得好好的运行判成失败。
    }
  }
}

/** 降级留痕：日志侧的那一半（遥测侧在 `model/client.ts`）。 */
async function noteDegradations(
  state: RunState,
  degradations: readonly ModelDegradation[],
): Promise<void> {
  for (const degradation of degradations) {
    await note(
      state,
      DEGRADATION_NOTICE_CODES[degradation.kind],
      degradation.code === undefined
        ? degradation.message
        : `${degradation.message}（触发码 ${degradation.code}）`,
    );
  }
}

/**
 * 认不出的终止原因留痕：日志侧那一半（宿主可见的通知在 `run.ts` 收尾时发）。
 *
 * **每一步都记，而不是只记最后一步**：一次运行里可能有若干步都撞上它，
 * 而终态只留得下最后一个。排查「这个端点到底回了些什么」要看的是全部。
 */
async function noteUnknownStopReason(state: RunState, result: ModelCallResult): Promise<void> {
  if (result.stopReason !== 'unknown') {
    return;
  }
  await note(
    state,
    UNKNOWN_STOP_NOTICE_CODE,
    `端点回了一个本端不认识的终止原因：「${result.rawStopReason ?? ''}」。` +
      '本次调用照常收下——模型已经答完，不因认不出这个值就把整轮判成失败。',
  );
}

export async function runStep(state: RunState): Promise<StepResult> {
  const request = await state.assembler.assemble();

  let outcome;
  try {
    outcome = await state.options.model.call(
      {
        model: state.options.modelName,
        messages: request.messages,
        ...(state.toolSchemas.length === 0 ? {} : { tools: state.toolSchemas }),
        ...(state.options.metadata === undefined ? {} : { metadata: state.options.metadata }),
        ...(state.options.maxOutputTokens === undefined
          ? {}
          : { maxOutputTokens: state.options.maxOutputTokens }),
      },
      {
        signal: state.options.signal,
        usage: state.usage,
        trimHistory,
      },
    );
  } catch (error: unknown) {
    // 中止不是失败：它有自己的终态，混进 error 会让宿主对一次用户主动停止的运行报警。
    if (isModelError(error, 'MODEL_ABORTED') || isAborted(state)) {
      state.interrupted = true;
      return STOPPED;
    }
    state.failure = toposErrorOf(error, 'MODEL_CALL_FAILED');
    return STOPPED;
  }

  state.steps += 1;
  state.stopReason = outcome.result.stopReason;
  state.rawStopReason = outcome.result.rawStopReason;
  // 紧挨着请求返回发：中间插任何 await，界面就会多等一个事件循环才敢冻结。
  endTextSegments(state, outcome.result);
  await noteDegradations(state, outcome.degradations);
  await noteUnknownStopReason(state, outcome.result);

  const toolCalls: readonly ToolCallRecord[] = outcome.result.toolCalls;
  await state.options.log.append([
    {
      type: 'assistant.message',
      ...(outcome.result.text === '' ? {} : { text: outcome.result.text }),
      ...(toolCalls.length === 0 ? {} : { toolCalls }),
    },
  ]);

  if (toolCalls.length === 0) {
    return { owesTools: false, halted: false };
  }

  const executed = await dispatchToolCalls(toolCalls, {
    runId: state.options.runId,
    tools: state.options.tools ?? [],
    context: state.options.toolContext,
    events: state.options.events,
    bus: state.options.bus,
    gate: state.options.gate,
    signal: state.options.signal,
    kindOf: kindOf(state),
    now: state.options.now,
  });

  const halted = await triage(state, executed);
  return { owesTools: !halted, halted };
}
