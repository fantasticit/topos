/**
 * 一个轮次：零个或多个步（design D1）。
 *
 * 轮次在第一次输入被认领**之前**开启，在无所欠时关闭。这个顺序不是细节：
 * **被拒绝的轮次与首次认领为空的轮次，仍然各自是一个持久轮次记录。**
 * 若轮次只在"确实要请求模型"时才开启，这两种尝试在日志里就会彻底消失，
 * 而它们恰恰是排障时最需要看到的——"为什么什么都没发生"只能靠它们回答。
 *
 * 留痕借 `session.notice` 承载（见 `types.ts` 的 `TURN_NOTICE_CODES`），
 * `code` 是结构化的，消费者据它分流而不必匹配文案。
 */
import { AGENT_PRE_STEP, AGENT_TURN_STOPPING, type PreStepDecision } from './events.js';
import { isAborted, note, type RunState } from './state.js';
import { runStep } from './step.js';
import {
  TURN_NOTICE_CODES,
  type ClaimedEvent,
  type StepClaim,
  type TurnOutcome,
  type TurnRecord,
} from './types.js';

interface TurnCursor {
  claimed: readonly ClaimedEvent[];
  owesTools: boolean;
  steps: number;
  outcome: TurnOutcome;
  reason: string | undefined;
}

async function preStep(
  state: RunState,
  turnIndex: number,
  cursor: TurnCursor,
): Promise<PreStepDecision> {
  const claim: StepClaim = { inputs: cursor.claimed };
  const payload = {
    runId: state.options.runId,
    sessionId: state.options.log.sessionId,
    turnIndex,
    stepIndex: cursor.steps,
    claim,
    owesTools: cursor.owesTools,
  };
  if (state.options.bus === undefined) {
    return { kind: 'proceed', claim };
  }
  return state.options.bus.run(AGENT_PRE_STEP, payload, async () => ({ kind: 'proceed', claim }));
}

/**
 * 走完一步的"前半程"：拦截、认领、落盘、预算检查。
 *
 * 返回 `false` 表示这一步不该发起模型请求，且轮次到此为止；`cursor.outcome`
 * 已经被写成了具体原因。
 */
async function prepare(state: RunState, turnIndex: number, cursor: TurnCursor): Promise<boolean> {
  const decision = await preStep(state, turnIndex, cursor);
  if (decision.kind === 'reject') {
    cursor.outcome = 'rejected';
    cursor.reason = decision.reason;
    await note(
      state,
      TURN_NOTICE_CODES.rejected,
      `轮次 ${turnIndex} 的输入被拦截器拒绝：${decision.reason}`,
    );
    return false;
  }

  const inputs = decision.claim.inputs;
  if (inputs.length === 0 && !cursor.owesTools) {
    cursor.outcome = 'empty';
    await note(
      state,
      TURN_NOTICE_CODES.empty,
      `轮次 ${turnIndex} 没有认领到任何输入，未发起模型请求。`,
    );
    return false;
  }
  if (inputs.length > 0) {
    // 改写后的输入照样落日志——「模型可见即已记录」对拦截器没有例外。
    await state.options.log.append(inputs);
  }

  if (isAborted(state)) {
    state.interrupted = true;
    cursor.outcome = 'stopped';
    // 与 `haltReasonOf` 同一句话：中止要说得出是谁掐的，两处口径必须一致。
    cursor.reason = haltReasonOf(state);
    return false;
  }
  if (state.steps >= state.maxTurns) {
    cursor.outcome = 'stopped';
    cursor.reason = `轮数预算 ${state.maxTurns} 已耗尽。`;
    return false;
  }
  return true;
}

/**
 * 这一步为什么停了。
 *
 * **中止与失败要分得开，且中止要说得出是谁掐的**：`state.failure` 为空时这里曾经
 * 一律写「运行提前终止。」——那句话对任何一种停法都成立，因而对任何一种都没用。
 * 而"是谁"就在中止信号的 `reason` 里，只是从来没人读过它。
 *
 * 信号的 `reason` 不是字符串时（`abort()` 不给值时默认是一个 `DOMException`）
 * 只说"被中止"，不把「AbortError: This operation was aborted」当成解释——
 * 那句话看着像原因，实际什么都没说。
 */
function haltReasonOf(state: RunState): string {
  if (state.failure !== undefined) {
    return state.failure.message;
  }
  if (!isAborted(state)) {
    return '运行提前终止。';
  }
  const reason: unknown = state.options.signal?.reason;
  return typeof reason === 'string' && reason.trim() !== '' ? `被中止（${reason}）` : '被中止。';
}

/** 取走此刻已交上来的插话（`SteerSource`）；没接插话源即空。 */
async function steered(state: RunState): Promise<readonly ClaimedEvent[]> {
  return (await state.options.steer?.()) ?? [];
}

export async function runTurn(
  state: RunState,
  turnIndex: number,
  firstClaim: readonly ClaimedEvent[],
): Promise<TurnRecord> {
  await note(state, TURN_NOTICE_CODES.started, `轮次 ${turnIndex} 开始。`);
  const cursor: TurnCursor = {
    claimed: firstClaim,
    owesTools: false,
    steps: 0,
    outcome: 'completed',
    reason: undefined,
  };

  for (;;) {
    if (!(await prepare(state, turnIndex, cursor))) {
      break;
    }
    const step = await runStep(state);
    cursor.steps += 1;
    if (step.halted) {
      cursor.outcome = 'stopped';
      cursor.reason = haltReasonOf(state);
      break;
    }
    if (step.owesTools) {
      // 欠着工具结果：同一轮次内继续下一步，不认领新输入；只把已交上来的插话接在工具结果之后。
      cursor.claimed = await steered(state);
      cursor.owesTools = true;
      continue;
    }
    cursor.owesTools = false;
    if (state.finalizedForBudget) {
      break;
    }
    // 模型这一步已收尾：此刻还有没并入的插话，就在同一轮里再走一步，而不是让它等下一轮。
    cursor.claimed = [...(await state.claim()), ...(await steered(state))];
    if (cursor.claimed.length === 0) {
      break;
    }
  }

  const record: TurnRecord = {
    index: turnIndex,
    steps: cursor.steps,
    outcome: cursor.outcome,
    reason: cursor.reason,
  };
  // 轮次终止的拦截点。**它改变不了终止这件事**，只是结束前最后一次插话的机会。
  await state.options.bus?.run(
    AGENT_TURN_STOPPING,
    {
      runId: state.options.runId,
      sessionId: state.options.log.sessionId,
      turnIndex,
      steps: cursor.steps,
      outcome: cursor.outcome,
    },
    async () => {},
  );
  /*
   * **原因要写进留痕**。这里曾经只写 `（${outcome}，${steps} 步）`，把刚算出来的
   * `cursor.reason` 整个丢了——于是从会话日志里**没有任何办法**分辨一次
   * 「stopped，1 步」走的是哪条路：模型调用炸了、还是被谁掐了。
   *
   * 用户的真实日志里有 5 个轮次是这个形态，而排查在这一步卡住：日志是唯一的证据，
   * 它却没记下已经算出来的那句话。
   */
  const why = cursor.reason === undefined ? '' : `：${cursor.reason}`;
  await note(
    state,
    TURN_NOTICE_CODES.ended,
    `轮次 ${turnIndex} 结束（${cursor.outcome}，${cursor.steps} 步）${why}`,
  );
  return record;
}
