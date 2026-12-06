/**
 * 一次运行：若干轮次，外加一条铁律——**恰好一个终态事件**（spec「中止与终态」）。
 *
 * 「恰好一个」难在有好几条路径都想收尾：正常跑完、模型调用失败、工具无法执行、
 * 中止信号在任意阶段到达、宿主的事件出口自己抛错。它们彼此还会竞争——
 * 中止到达时主流程往往正卡在一次模型请求上，之后它还会自己走完并试图再收一次尾。
 *
 * 解法是一个**闭锁**：所有路径都只能经 `settle()` 发终态，第一个到的赢，
 * 之后的调用是空操作。不是"小心别发两次"，而是"发第二次这件事在结构上做不到"。
 *
 * 中止的另一半同样重要：**不能只靠主流程自己发现中止**。传输层若忽略信号一直挂着，
 * 主流程就永远回不来，宿主便陷入无限等待。因此这里让主流程与中止信号赛跑，
 * 中止先到就直接收尾——主流程之后爱跑多久跑多久，它已经发不出第二个终态了。
 */
import { resolveRunStop, type RunStopReason } from '../model/result.js';
import type { AgentEvent, RunStatus, ToposError, Usage } from '../protocol/events.js';
import type { SessionEvent } from '../session/types.js';

import { createRunState, isAborted, toposErrorOf, type RunState } from './state.js';
import { createTerminalGate } from './terminal.js';
import { runTurn } from './turn.js';
import { recoverUnsettledToolCalls } from './recovery.js';
import {
  RUN_SETTLED_FAILED_NOTICE_CODE,
  type LoopRunOptions,
  type LoopRunResult,
} from './types.js';

/**
 * 事件出口的护栏。宿主的 sink 抛错不该把一次已经跑完的运行也带下水——
 * 更要紧的是：它绝不能阻止终态事件之后的清理，否则一个写坏的界面能让运行永远不结束。
 *
 * 注意这条宽容**只适用于观察性事件**。权限审批走的是另一条路（`security/approval.ts`），
 * 那里通道故障一律判拒绝——两条路径的降级方向刻意相反。
 */
function guardedSink(options: LoopRunOptions): (event: AgentEvent) => void {
  return (event: AgentEvent): void => {
    try {
      options.events?.(event);
    } catch {
      // 观察是附加品。
    }
  };
}

function abortRace(signal: AbortSignal | undefined): {
  readonly promise: Promise<'aborted'>;
  detach(): void;
} {
  if (signal === undefined) {
    return { promise: new Promise<'aborted'>(() => {}), detach: () => {} };
  }
  if (signal.aborted) {
    return { promise: Promise.resolve('aborted'), detach: () => {} };
  }
  let detach = (): void => {};
  const promise = new Promise<'aborted'>((resolve) => {
    const onAbort = (): void => resolve('aborted');
    signal.addEventListener('abort', onAbort, { once: true });
    detach = (): void => {
      signal.removeEventListener('abort', onAbort);
    };
  });
  return { promise, detach };
}

/**
 * 轮次外层：一个轮次结束后若还有新输入，就再开一个轮次。
 *
 * 第一次**无条件**开轮次，哪怕认领为空——空认领仍要留下一条持久轮次记录。
 */
async function runTurns(state: RunState): Promise<void> {
  let turnIndex = 0;
  for (;;) {
    const claimed = await state.claim();
    if (turnIndex > 0 && claimed.length === 0) {
      return;
    }
    state.turns.push(await runTurn(state, turnIndex, claimed));
    turnIndex += 1;
    if (
      state.failure !== undefined ||
      state.interrupted ||
      state.finalizedForBudget ||
      state.steps >= state.maxTurns
    ) {
      return;
    }
  }
}

/**
 * **谁掐的**，从中止信号上取。
 *
 * 这个信息此前从来没被捕获过：`resolveRunStop` 对中止只给一个分类词 `'interrupted'`，
 * 而"是谁"在信号的 `reason` 里。桌面宿主里能掐一次运行的至少有三样——用户按了停止、
 * 会话被归档、宿主收场——**三者在线上完全同形**，而界面对中止是静默的，于是后两种
 * 在屏幕上就成了"上一轮对话莫名结束"（用户实测原话）。
 *
 * **只在中止时取**：别的终态下信号可能也已中止（收尾时 `dispose` 会掐它），
 * 那时写上去会把一次正常收尾说成"被谁掐了"。
 *
 * **不是字符串就当没给**：`abort()` 的 `reason` 是 `unknown`，默认值是一个
 * `DOMException`。把它 `String()` 一下会得到「AbortError: This operation was aborted」
 * ——那句话冒充"原因"比没有原因更糟，它看着像一条解释。
 */
function interruptedByOf(
  status: RunStatus,
  signal: AbortSignal | undefined,
): { interruptedBy?: string } {
  if (status !== 'interrupted') {
    return {};
  }
  const reason: unknown = signal?.reason;
  return typeof reason === 'string' && reason.trim() !== '' ? { interruptedBy: reason } : {};
}

function statusOf(state: RunState): { status: RunStatus; reason: RunStopReason } {
  return resolveRunStop({
    stopReason: state.stopReason,
    turnsUsed: state.steps,
    maxTurns: state.maxTurns,
    interrupted: state.interrupted,
    failed: state.failure !== undefined,
  });
}

/**
 * 三种**非正常结束但也不是出错**的状态，各配一条通知。
 *
 * 不把它们塞进 `run.finished.error`：协议规定那个字段只在 `status === 'error'`
 * 时有意义，借位会让宿主的「有 error 就当失败处理」这类分支误判。
 * 但也不能只给一个状态值就完事——三者的后续处理完全不同（调预算或拆任务、
 * 直接续写、去看端点到底回了什么），宿主需要知道该走哪条。
 */
const STATUS_NOTICES: Partial<Record<RunStatus, { code: string; message: string }>> = {
  max_turns: {
    code: 'MAX_TURNS_REACHED',
    message:
      '轮数预算已耗尽，模型仍未收尾。这是一次未完成的运行，不是正常结束。' +
      '请调高本次运行的轮数预算，或将任务拆小后重新提交。',
  },
  truncated: {
    code: 'OUTPUT_TRUNCATED',
    message:
      '模型输出达到长度上限被截断。被截断的部分往往看起来是完整的，请勿直接当作最终答案。' +
      '可以让它从断点继续输出，不必重新开始。',
  },
  unknown_stop: {
    code: 'STOP_REASON_UNKNOWN',
    message:
      '端点返回了一个本客户端不认识的终止原因。模型的回答已经保留——不会因为无法识别该值' +
      '就将整轮判为失败；但也不应视为正常结束，那会把可能被截断的输出当成完整答案。',
  },
};

/**
 * 补上只有此刻才知道的那句话：**端点原样回的那个字符串**。
 *
 * 状态与静态文案都只说得出「不认识」，说不出「收到的是什么」，而后者才是排查的起点。
 */
function statusNoticeOf(
  status: RunStatus,
  rawStopReason: string | undefined,
): { code: string; message: string } | undefined {
  const notice = STATUS_NOTICES[status];
  if (notice === undefined || status !== 'unknown_stop') {
    return notice;
  }
  return { ...notice, message: `${notice.message}端点原样回的值是「${rawStopReason ?? ''}」。` };
}

/**
 * 把这次运行**怎么收的场、烧了多少**记进会话日志（`topos-observability` D1）。
 *
 * 数据全部来自已经算好的那一份，本函数一个数字都不自己算：`status` / `usage` /
 * `steps` 取自本次运行的状态，`interruptedBy` 由调用方连同 `run.finished` 一起给下来
 * ——**同源**，不是第二处判定。两处各判一次必然漂移，而漂移了没有任何东西会报错。
 *
 * **失败不上抛、但也不静默。** 终态事件是这一层的铁律（一个发不出终态的运行会让宿主
 * 永远等下去），因此写不进去只留一条带码的痕迹，把终态照常发出去。
 */
async function recordSettled(
  options: LoopRunOptions,
  emit: (event: AgentEvent) => void,
  settled: {
    readonly status: RunStatus;
    readonly usage: Usage;
    readonly steps: number;
    readonly peakInputTokens: number;
    readonly error: ToposError | undefined;
    readonly interruptedBy: { interruptedBy?: string };
  },
): Promise<void> {
  const event: SessionEvent = {
    type: 'run.settled',
    // 与这次运行的 `run.model` **是同一个值**，两条据此配对。
    runId: options.runId,
    status: settled.status,
    usage: settled.usage,
    steps: settled.steps,
    // 一次请求都没成功发出去时没有"最大的那一次"，**不写这个键**而不是写 0。
    ...(settled.steps === 0 ? {} : { peakInputTokens: settled.peakInputTokens }),
    // 码，不是文案：归因据它分流。没有失败就**不写这个键**。
    ...(settled.error === undefined ? {} : { errorCode: settled.error.code }),
    // 完整错误一并落盘：重启后失败块要靠它说出类别、来源与下一步（协议 15）。
    ...(settled.error === undefined ? {} : { error: settled.error }),
    ...settled.interruptedBy,
    at: (options.now ?? Date.now)(),
  };
  try {
    await options.log.append([event]);
  } catch (error: unknown) {
    emit({
      type: 'notice',
      level: 'warn',
      code: RUN_SETTLED_FAILED_NOTICE_CODE,
      message: `本次运行的收尾记录未能写入会话日志：${
        error instanceof Error ? error.message : String(error)
      }。运行本身已正常结束，但它的用量与失败码事后无法重建。`,
    });
  }
}

export async function runAgentLoop(options: LoopRunOptions): Promise<LoopRunResult> {
  const { budgetMs, signal } = options;
  if (budgetMs === undefined) {
    return runLoop(options);
  }
  const timer = new AbortController();
  const deadline = setTimeout(() => timer.abort('运行时间预算已耗尽'), budgetMs);
  deadline.unref();
  try {
    return await runLoop({
      ...options,
      signal: signal === undefined ? timer.signal : AbortSignal.any([signal, timer.signal]),
    });
  } finally {
    clearTimeout(deadline);
  }
}

async function runLoop(options: LoopRunOptions): Promise<LoopRunResult> {
  const state = createRunState(options);
  const emit = guardedSink(options);
  const gate = createTerminalGate(emit);
  const now = options.now ?? Date.now;
  const startedAt = state.startedAt;

  // 运行标识**冗余进事件本身**：视图层要同时呈现它与会话标识，不该为此去取帧头。
  emit({ type: 'run.started', runId: options.runId, sessionId: options.log.sessionId });

  const aborted = abortRace(options.signal);
  try {
    const finished = await Promise.race([
      recoverUnsettledToolCalls(options.log)
        .then(() => runTurns(state))
        .then(() => 'done' as const),
      aborted.promise,
    ]);
    if (finished === 'aborted') {
      state.interrupted = true;
    }
  } catch (error: unknown) {
    // 认不出来的异常也必须有终态：抛出去等于让宿主永远等下去。
    if (isAborted(state)) {
      state.interrupted = true;
    } else {
      state.failure = toposErrorOf(error, 'MODEL_CALL_FAILED');
    }
  } finally {
    aborted.detach();
  }

  /*
   * **先等运行派出的执行体收尾，再给这次运行盖章。**
   *
   * 模型循环返回只能说明它自己不再欠工具结果；派生运行、组内成员等执行体
   * 仍可能在收尾。这一步必须位于墙钟结算和 `run.settled` / `run.finished`
   * 之前，否则实时界面与历史回放会同时得到一个过早的终点。
   */
  let settlementFailed = false;
  let settlementError: unknown;
  try {
    await options.settle?.();
  } catch (error: unknown) {
    // 收尾钩子失败照旧要上抛，但必须先发出本运行唯一的终态。
    settlementFailed = true;
    settlementError = error;
  }

  const { status, reason } = statusOf(state);
  const error = state.failure;
  state.usage.wallMs = now() - startedAt;

  const notice = statusNoticeOf(status, state.rawStopReason);
  if (notice !== undefined) {
    emit({ type: 'notice', level: 'warn', code: notice.code, message: notice.message });
  }
  /*
   * **`interruptedBy` 只判这一次**，随后同时喂给终态事件与落盘的收场记录。
   * 各判一次的话，两条记录会在某个边角悄悄说出不同的话，而没有任何东西会报错。
   */
  const interruptedBy = interruptedByOf(status, options.signal);
  // **先落盘，再报终态**：宿主收到终态就可能立刻去读日志，那时这条记账必须已经在了。
  await recordSettled(options, emit, {
    status,
    usage: state.usage,
    steps: state.steps,
    peakInputTokens: state.peakInputTokens,
    error,
    interruptedBy,
  });
  gate.settle({
    type: 'run.finished',
    status,
    usage: state.usage,
    ...(state.steps === 0 ? {} : { peakInputTokens: state.peakInputTokens }),
    ...(error === undefined ? {} : { error }),
    ...interruptedBy,
  });

  if (settlementFailed) {
    throw settlementError;
  }

  return {
    status,
    reason,
    rawStopReason: state.rawStopReason,
    usage: state.usage,
    steps: state.steps,
    turns: state.turns,
    error,
    toolOutcomes: state.toolOutcomes,
  };
}
