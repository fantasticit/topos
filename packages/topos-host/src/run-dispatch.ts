import type { ToposHost } from './host.js';
import type { RunBudgetLease } from './budget.js';
import { enqueueIfBusy, pumpQueuedSessions, requeueIfFull } from './run-queue.js';
import { noteSandboxGovernance } from './sandbox-audit-driver.js';
import type { QueuedInput, SessionPhase } from './types.js';
import { assertRestartAllowed } from './restart-readiness.js';

export interface AuditedRunReservation {
  readonly lease: RunBudgetLease;
  releaseDispatch(): void;
}

/**
 * 在异步治理审计之前原子预留并发格；未取得格子的提交回到原队列位置。
 * 返回预算凭证时，driver 必须用 acquire 将这枚预留转成运行占位。
 */
export async function reserveAuditedRun(
  host: ToposHost,
  sessionId: string,
  input: QueuedInput,
  phase: SessionPhase,
  fromQueue: boolean,
): Promise<AuditedRunReservation | undefined> {
  assertRestartAllowed(host);
  if (!fromQueue && enqueueIfBusy(host, sessionId, phase, input)) {
    return undefined;
  }
  if (!fromQueue && !host.sessions.beginDispatch(sessionId, input.id)) {
    enqueueIfBusy(host, sessionId, phase, input);
    return undefined;
  }
  const lease = host.runBudget.reserve();
  if (lease === undefined) {
    if (fromQueue) {
      requeueIfFull(host, sessionId, input);
    } else {
      host.sessions.releaseDispatch(sessionId, input.id);
      enqueueIfBusy(host, sessionId, phase, input);
    }
    return undefined;
  }
  try {
    await noteSandboxGovernance(host, { ...input, sessionId });
    return {
      lease,
      releaseDispatch: () => releaseDirectDispatch(host, sessionId, input.id, fromQueue),
    };
  } catch (error: unknown) {
    releaseDirectDispatch(host, sessionId, input.id, fromQueue);
    host.runBudget.cancelReservation(lease);
    throw error;
  }
}

/** 直提专用的派发位收尾；队列认领的派发位由 dispatchClaimed 持有。 */
function releaseDirectDispatch(
  host: ToposHost,
  sessionId: string,
  inputId: string,
  fromQueue: boolean,
): void {
  if (fromQueue) {
    return;
  }
  host.sessions.releaseDispatch(sessionId, inputId);
  pumpQueuedSessions(host);
}
