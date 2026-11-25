/**
 * 一次运行活着期间的可变状态，以及三个跟它绑在一起的小工具。
 *
 * 单独成文件是为了让 `step.ts` / `turn.ts` / `run.ts` 三者共享同一份状态定义，
 * 而不必互相 import（那会立刻成环）。依赖方向是单向的：
 * `state → step → turn → run`。
 */
import { isModelError } from '../model/types.js';
import { emptyUsage, type ToposError, type Usage } from '../protocol/events.js';
import type { FailureBudgetKind } from '../session/failure-guidance.js';
import { createModelRequestAssembler, type ModelRequestAssembler } from '../session/request.js';
import type { SessionEvent } from '../session/types.js';
import type { ToolSchema } from '../model/types.js';

import { initialAdvertised, toolSchemaOf } from './tool-advertising.js';

import type { LoopErrorCode } from './failure.js';
import {
  DEFAULT_MAX_RETRYABLE_FAILURES,
  DEFAULT_MAX_TOOL_FAILURES,
  DEFAULT_MAX_TURNS,
  defaultToolKind,
  type ClaimSource,
  type LoopRunOptions,
  type ModelVisibleEvent,
  type ToolCallOutcome,
  type TurnRecord,
} from './types.js';

export interface RunState {
  readonly options: LoopRunOptions;
  readonly startedAt: number;
  /** 从日志投影模型历史的唯一入口；内部跑「模型可见即已记录」的不变量校验。 */
  readonly assembler: ModelRequestAssembler;
  readonly claim: ClaimSource;
  readonly maxTurns: number;
  readonly maxToolFailures: number;
  readonly maxRetryableFailures: number;
  /**
   * 本步发给模型的工具表。**只在两步之间变大**（延迟加载展开，`tool-advertising.ts`），
   * 一步之内不变：重试同一步发的是同一张表。
   */
  toolSchemas: readonly ToolSchema[];
  /** 已广告的工具名，顺序即工具表顺序。没有延迟配置时就是全集。 */
  readonly advertised: string[];
  readonly usage: Usage;
  readonly turns: TurnRecord[];
  readonly toolOutcomes: ToolCallOutcome[];
  /** 已发起的模型请求次数。它就是 `resolveRunStop` 的 `turnsUsed`。 */
  steps: number;
  /**
   * 单次模型请求的最大输入量（含缓存命中与写入），落进 `run.settled.peakInputTokens`。
   * `usage` 是逐次累加的总和，说不出任何一次请求有多大。
   */
  peakInputTokens: number;
  /** 连续几步模型发出的工具调用全都入参残缺（`DEFAULT_MAX_TRUNCATED_TOOL_STEPS`）。 */
  truncatedToolSteps: number;
  /** 已累计的 `ran-and-failed` 次数。另外三类**不进这个数**。 */
  toolFailures: number;
  /** 已累计的 `ran-but-retryable` 次数（超时）。它有自己更宽的一份预算。 */
  retryableFailures: number;
  /**
   * 自救提醒**已经发到第几档**，`failure-guidance.ts` 的阈值表下标，**两份预算各记各的**。
   *
   * 记"发到第几档"而不是"发过几条"：阈值单调递增而计数只增不减，一个下标就说得清
   * "哪几档已经喊过"。**跨轮次不复位**——同一次运行里同一档喊两遍，第二遍只是噪声。
   *
   * ## 为什么不能共用一个游标
   *
   * 共用是第一版的写法，理由写着"两档说的是停下诊断与交付，与压力来自哪一份无关"。
   * 那句话在提醒正文按预算分叉之后**当场失效**：两份的诊断建议现在是两套不同的话
   * （一份让你去读 stderr，一份让你去调墙钟）。共用游标于是有一个实打实的后果——
   * 主预算先爬到四分之三把游标推到底，之后超时预算从 0 涨到 99%，**一个字都发不出来**，
   * 而那正是这一节要修的那个 bug 的镜像形态。
   */
  guidanceLevels: Record<FailureBudgetKind, number>;
  /**
   * 「运行固定属性」类失败码各自撞了几次（`failure.ts` 的 `RUN_FIXED_FAILURE_CODES`）。
   *
   * **按码分别计数，不合成一个总数**：两个不同的死路各撞两次，与同一个死路撞四次，
   * 是两回事——前者模型还在换方向，后者它已经原地打转。合成总数就分不出来了。
   */
  readonly runFixedFailures: Map<string, number>;
  /** 本次运行已取过字节的图像定位符（`inline-media.ts`），每步复用。 */
  readonly inlineMedia: import('./inline-media.js').InlineMediaCache;
  /** 本次运行最近一份预算投影的省略序号，用于识别缓存前部的变更。 */
  windowOmissions: string;
  contextManaged?: boolean;
  finalizedForBudget: boolean;
  stopReason: import('../model/types.js').ModelStopReason | undefined;
  /** 端点原样回的终止原因；只有 `stopReason === 'unknown'` 时才有值，随终态留痕。 */
  rawStopReason: string | undefined;
  interrupted: boolean;
  /** 非空即"这次运行必须停下"，内容就是发给宿主的结构化错误。 */
  failure: ToposError | undefined;
}

/**
 * 一次性的认领源：第一次给出起始输入，之后一律为空。
 *
 * **转出去**是因为组合根要把「等成员」那条源接在它后面（`composition/member-claim.ts`）：
 * `createRunState` 里 `claim` 与 `input` 是二选一的（给了 `claim` 就不看 `input`），
 * 于是任何一条组合出来的源都必须自己先把起始输入交出来。在那边照抄一份的话，
 * 两份"第一次给、之后为空"的语义迟早分叉。
 */
export function oneShotClaim(input: readonly ModelVisibleEvent[]): ClaimSource {
  let pending: readonly ModelVisibleEvent[] | undefined = input;
  return () => {
    const claimed = pending ?? [];
    pending = undefined;
    return claimed;
  };
}

export function createRunState(options: LoopRunOptions): RunState {
  const tools = options.tools ?? [];
  const advertised = initialAdvertised(tools, options.toolDeferral?.advertised);
  return {
    options,
    startedAt: (options.now ?? Date.now)(),
    assembler: createModelRequestAssembler({
      log: options.log,
      audience: { runId: options.runId },
      ...(options.invariant === undefined ? {} : { invariant: options.invariant }),
    }),
    claim: options.claim ?? oneShotClaim(options.input ?? []),
    maxTurns: options.maxTurns ?? DEFAULT_MAX_TURNS,
    maxToolFailures: options.maxToolFailures ?? DEFAULT_MAX_TOOL_FAILURES,
    maxRetryableFailures: options.maxRetryableFailures ?? DEFAULT_MAX_RETRYABLE_FAILURES,
    // 按广告顺序，不按全集顺序：从历史恢复的展开排在表尾（`composition/deferred-runtime.ts`）。
    toolSchemas: advertised.flatMap((name) => {
      const tool = tools.find((one) => one.name === name);
      return tool === undefined ? [] : [toolSchemaOf(tool)];
    }),
    advertised,
    usage: emptyUsage(),
    turns: [],
    toolOutcomes: [],
    steps: 0,
    peakInputTokens: 0,
    truncatedToolSteps: 0,
    toolFailures: 0,
    retryableFailures: 0,
    guidanceLevels: { tool: 0, retryable: 0 },
    runFixedFailures: new Map<string, number>(),
    inlineMedia: new Map(),
    windowOmissions: '',
    finalizedForBudget: false,
    stopReason: undefined,
    rawStopReason: undefined,
    interrupted: false,
    failure: undefined,
  };
}

export function kindOf(state: RunState): (name: string) => ReturnType<typeof defaultToolKind> {
  return state.options.kindOf ?? defaultToolKind;
}

/** 追加一条记账留痕。**失败不上抛**：日志写不进去不该把一次本来在跑的运行打断。 */
export async function note(state: RunState, code: string, message: string): Promise<void> {
  const event: SessionEvent = {
    type: 'session.notice',
    level: 'info',
    message,
    code,
    at: (state.options.now ?? Date.now)(),
  };
  await state.options.log.append([event]);
}

/**
 * 把任何抛出来的东西变成协议层的结构化错误。
 *
 * `ModelError` 走它自己的 `toToposError()`——**下层接缝的码必须一路带到宿主**
 * （design D3 铁律），不能在这里被替换成一个泛化的 `MODEL_CALL_FAILED`。
 */
export function toposErrorOf(error: unknown, fallback: LoopErrorCode): ToposError {
  if (isModelError(error)) {
    return error.toToposError();
  }
  return {
    code: fallback,
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
  };
}

/** 中止是否已经发生。中止与失败是两回事，判定顺序在 `resolveRunStop` 里已经写死。 */
export function isAborted(state: RunState): boolean {
  return state.options.signal?.aborted === true;
}
