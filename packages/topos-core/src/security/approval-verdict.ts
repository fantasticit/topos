import type { ApprovalDecision, BoundaryViolation } from '../protocol/requests.js';

import { approvalInputDigest } from './approval-policy-gate.js';
import type {
  ApprovalCause,
  ApprovalContext,
  ApprovalOutcome,
  ApprovalSubject,
  PermissionAnswer,
  PreparedApprovalPolicy,
} from './types.js';

/** 冻结到底。冻结的是克隆，因此调用方之后改原对象也影响不到审批。 */
function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  for (const nested of Object.values(value as Record<string, unknown>)) {
    deepFreeze(nested);
  }
  return Object.freeze(value);
}

export function snapshotApprovalSubject(subject: ApprovalSubject): ApprovalSubject {
  let input = subject.input;
  if (input !== null && typeof input === 'object') {
    try {
      input = deepFreeze(structuredClone(input));
    } catch {
      input = deepFreeze(input);
    }
  }
  return { ...subject, input };
}

export interface Verdict {
  readonly decision: ApprovalDecision;
  readonly cause: ApprovalCause;
  readonly reason: string;
}

export const TIMED_OUT: Verdict = {
  decision: 'rejected',
  cause: 'timeout',
  reason: '权限审批在时限内没有得到应答，按拒绝处理：无人应答不等于默许。',
};

export const SEND_FAILED: Verdict = {
  decision: 'rejected',
  cause: 'send-failed',
  reason: '权限审批请求未能送达（应答通道故障），按拒绝处理：发不出去的审批不得放行。',
};

export const ABORTED: Verdict = {
  decision: 'cancelled',
  cause: 'aborted',
  reason: '运行已被中止，本次权限审批随之取消，被审批的操作未执行。',
};

export const NO_CHANNEL: Verdict = {
  decision: 'unavailable',
  cause: 'no-channel',
  reason:
    '当前环境没有可用的权限应答通道，本次调用未获授权因而未执行。' +
    '这不是「用户拒绝」：调用方可以对二者采取不同策略。',
};

export const MISMATCHED: Verdict = {
  decision: 'rejected',
  cause: 'mismatched',
  reason: '收到的应答绑定的是另一次审批，按拒绝处理：对不上号的同意不予采信。',
};

export function answeredVerdict(answer: PermissionAnswer): Verdict {
  const reason =
    answer.reason ??
    {
      'allowed-once': '用户本次允许该操作。',
      rejected: '用户拒绝了该操作。请换一种不触碰该边界的做法，或向用户说明为什么必须如此。',
      cancelled: '用户取消了本次审批，该操作未执行。',
      unavailable: '应答方声明没有可用的应答通道。',
    }[answer.decision];
  return { decision: answer.decision, cause: 'answered', reason };
}

export function outcomeOf(
  context: ApprovalContext,
  verdict: Verdict,
  violation: ApprovalOutcome['violation'],
  policy?: PreparedApprovalPolicy | undefined,
): ApprovalOutcome {
  return {
    approvalId: context.approvalId,
    callId: context.callId,
    toolName: context.toolName,
    decision: verdict.decision,
    cause: verdict.cause,
    input: context.input,
    reason: verdict.reason,
    violation,
    ...(context.auditId === undefined ? {} : { auditId: context.auditId }),
    ...(policy === undefined
      ? {}
      : {
          decisionSource: policy.source,
          ...(policy.matchedRuleId === undefined ? {} : { matchedRuleId: policy.matchedRuleId }),
          mode: policy.mode,
          modeSource: policy.modeSource,
          evaluatedTarget: policy.target,
        }),
  };
}

export function effectiveViolationOf(
  subject: ApprovalSubject,
  violation: BoundaryViolation | undefined,
  policy: PreparedApprovalPolicy | undefined,
): BoundaryViolation | undefined {
  if (violation !== undefined || policy === undefined || policy.effect === 'read') {
    return violation;
  }
  if (policy.effect === 'unknown') {
    return {
      kind: 'tool.unknown-side-effect',
      tool: subject.toolName,
      inputHash:
        policy.target.kind === 'exact-call'
          ? policy.target.inputHash
          : approvalInputDigest(subject.input),
    };
  }
  return { kind: 'tool.side-effect', tool: subject.toolName, effect: policy.effect };
}

export function deniedReason(policy: PreparedApprovalPolicy): string {
  if (policy.source === 'hard-protection') {
    return '该操作受到内核强制保护，不能通过审批放行。';
  }
  if (policy.source === 'deny-rule') {
    return '该操作命中了生效中的拒绝规则，未执行。';
  }
  return '当前运行没有可用的应答通道，且没有可用的长期规则或任务预批准。';
}

export function allowedReason(policy: PreparedApprovalPolicy): string {
  if (policy.source === 'allow-rule') {
    return '该操作命中了生效中的允许规则。';
  }
  if (policy.source === 'task-preapproval') {
    return '该操作已由本次任务预先批准。';
  }
  return '当前审批模式允许该操作自动执行。';
}
