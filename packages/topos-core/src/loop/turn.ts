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
  type ModelVisibleEvent,
  type StepClaim,
  type TurnOutcome,
  type TurnRecord,
} from './types.js';

interface TurnCursor {
  claimed: readonly ModelVisibleEvent[];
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
    cursor.reason = '运行已被中止。';
    return false;
  }
  if (state.steps >= state.maxTurns) {
    cursor.outcome = 'stopped';
    cursor.reason = `轮数预算 ${state.maxTurns} 已耗尽。`;
    return false;
  }
  return true;
}

export async function runTurn(
  state: RunState,
  turnIndex: number,
  firstClaim: readonly ModelVisibleEvent[],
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
      cursor.reason = state.failure?.message ?? '运行提前终止。';
      break;
    }
    if (step.owesTools) {
      // 欠着工具结果：同一轮次内继续下一步，且这一步不认领任何新输入。
      cursor.claimed = [];
      cursor.owesTools = true;
      continue;
    }
    cursor.owesTools = false;
    cursor.claimed = await state.claim();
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
  await note(
    state,
    TURN_NOTICE_CODES.ended,
    `轮次 ${turnIndex} 结束（${cursor.outcome}，${cursor.steps} 步）。`,
  );
  return record;
}
