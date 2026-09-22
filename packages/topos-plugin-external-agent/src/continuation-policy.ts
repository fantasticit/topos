import type { ExternalTask } from './task-types.js';

export interface ContinuationPolicy {
  readonly enabled: boolean;
  readonly warnRatio: number;
  readonly rotateRatio: number;
  readonly maxTurns: number;
}
export const DEFAULT_CONTINUATION_POLICY: ContinuationPolicy = {
  enabled: true,
  warnRatio: 0.7,
  rotateRatio: 0.8,
  maxTurns: 12,
};

export function continuationPolicyOf(raw: unknown): ContinuationPolicy {
  if (raw === undefined) {
    return { ...DEFAULT_CONTINUATION_POLICY };
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error('自动续接策略无效。');
  }
  const value = raw as ContinuationPolicy;
  if (
    typeof value.enabled !== 'boolean' ||
    !Number.isFinite(value.warnRatio) ||
    !Number.isFinite(value.rotateRatio) ||
    value.warnRatio <= 0 ||
    value.warnRatio >= value.rotateRatio ||
    value.rotateRatio > 0.95 ||
    !Number.isSafeInteger(value.maxTurns) ||
    value.maxTurns < 1 ||
    value.maxTurns > 100
  ) {
    throw new Error('续接阈值必须递增且不超过 95%，轮次周期须为 1 至 100。');
  }
  return {
    enabled: value.enabled,
    warnRatio: value.warnRatio,
    rotateRatio: value.rotateRatio,
    maxTurns: value.maxTurns,
  };
}

export function continuationReason(
  task: ExternalTask,
  policy: ContinuationPolicy,
): 'capacity' | 'periodic' | undefined {
  if (
    !policy.enabled ||
    !task.providerSessionId ||
    task.deliveryBlocked ||
    task.continuationPaused
  ) {
    return undefined;
  }
  const observed = currentContextMeasurement(task);
  const used = observed?.contextUsed ?? observed?.latestInput;
  const capacity = observed?.capacity;
  if (
    used &&
    capacity &&
    capacity.value > 0 &&
    used.generation === capacity.generation &&
    used.instructionId === capacity.instructionId
  ) {
    return used.value / capacity.value >= policy.rotateRatio ? 'capacity' : undefined;
  }
  const previous = task.continuations?.at(-1)?.completedTurns ?? 0;
  const completed = task.turns?.filter((turn) => turn.status === 'completed').length ?? 0;
  return completed - previous >= policy.maxTurns ? 'periodic' : undefined;
}

export function currentContextMeasurement(task: ExternalTask) {
  const turn = task.turns?.at(-1);
  if (
    !task.providerSessionId ||
    turn?.providerSessionId !== task.providerSessionId ||
    turn.observation?.generation !== task.observation?.generation
  ) {
    return undefined;
  }
  return turn.observation;
}
