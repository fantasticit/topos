import type { ApprovalDecision } from '../protocol/requests.js';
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

/**
 * 一次裁决的两份文字，读者不同：
 *  - `modelText` 进工具结果给模型：「本次操作未执行：<原因>。重试无效，请<下一步>」；
 *  - `userText` 进安全审计记录给人（`rules/user-facing-copy.md`）：发生了什么、为什么、接下来做什么。
 * 放行类裁决的两份可以相同。
 */
export interface VerdictTexts {
  readonly modelText: string;
  readonly userText: string;
}

export interface Verdict extends VerdictTexts {
  readonly decision: ApprovalDecision;
  readonly cause: ApprovalCause;
}

/** 两份文字落到 `ApprovalOutcome` 上的形状；`reason` 是拆字段之前的同义旧字段，恒等于 `modelText`。 */
export function outcomeTexts(
  texts: VerdictTexts,
): Pick<ApprovalOutcome, 'modelText' | 'userText' | 'reason'> {
  return { modelText: texts.modelText, userText: texts.userText, reason: texts.modelText };
}

/** 放行类裁决：两份文字相同。 */
export function sameText(text: string): VerdictTexts {
  return { modelText: text, userText: text };
}

export const TIMED_OUT: Verdict = {
  decision: 'rejected',
  cause: 'timeout',
  modelText:
    '本次操作未执行：审批请求在时限内没有得到应答。重试无效，请告知用户需要在审批请求出现时及时处理。',
  userText:
    '审批请求在时限内没有得到应答，已按拒绝处理。如仍需执行，请让任务重新发起该操作并及时处理审批。',
};

export const SEND_FAILED: Verdict = {
  decision: 'rejected',
  cause: 'send-failed',
  modelText: '本次操作未执行：审批请求未能送达用户。重试无效，请告知用户审批请求没有送达。',
  userText: '审批请求未能送达，已按拒绝处理。请确认应用与任务的连接正常后重试。',
};

export const ABORTED: Verdict = {
  decision: 'cancelled',
  cause: 'aborted',
  modelText: '本次操作未执行：运行已被中止，审批随之取消。',
  userText: '任务已中止，审批随之取消，操作未执行。',
};

export const NO_CHANNEL: Verdict = {
  decision: 'unavailable',
  cause: 'no-channel',
  /*
   * 「不是用户拒绝」这件事由 `decision: 'unavailable'` 与 `cause` 字段表达，宿主据它
   * 采取与拒绝不同的策略；`modelText` 只写事实与下一步。
   */
  modelText:
    '本次操作未执行：当前环境没有可用的权限应答通道。重试无效，请告知用户需要在能应答审批的环境中运行。',
  userText: '当前环境无法发起审批，操作未执行。请在能处理审批请求的环境中重新运行该任务。',
};

export const MISMATCHED: Verdict = {
  decision: 'rejected',
  cause: 'mismatched',
  modelText:
    '本次操作未执行：收到的审批应答对应的是另一次请求。重试无效，请告知用户这次审批没有生效。',
  userText: '收到的应答对应的是另一次审批，已按拒绝处理。如仍需执行，请在审批请求出现时重新处理。',
};

const ANSWERED_TEXTS: Readonly<Record<ApprovalDecision, VerdictTexts>> = {
  'allowed-once': sameText('用户允许了本次操作。'),
  rejected: {
    modelText:
      '本次操作未执行：用户拒绝了该操作。重试无效，请换一种不触碰该边界的做法，或告知用户为什么必须如此。',
    userText: '用户拒绝了该操作，操作未执行。',
  },
  cancelled: {
    modelText: '本次操作未执行：用户取消了本次审批。重试无效，请询问用户接下来怎么做。',
    userText: '用户取消了本次审批，操作未执行。',
  },
  unavailable: {
    modelText:
      '本次操作未执行：应答方声明无法处理审批。重试无效，请告知用户需要在能应答审批的环境中运行。',
    userText: '应答方无法处理审批，操作未执行。请在能处理审批请求的环境中重新运行该任务。',
  },
};

export function answeredVerdict(answer: PermissionAnswer): Verdict {
  const texts = ANSWERED_TEXTS[answer.decision];
  // 应答方附的说明是人写给人的：原样进审计；模型那份只在固定句之后带上它。
  const note = answer.reason?.trim();
  return {
    decision: answer.decision,
    cause: 'answered',
    modelText: note ? `${texts.modelText}应答说明：${note}` : texts.modelText,
    userText: note ? note : texts.userText,
  };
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
    ...outcomeTexts(verdict),
    violation,
    ...(context.auditId === undefined ? {} : { auditId: context.auditId }),
    ...(policy === undefined
      ? {}
      : {
          decisionSource: policy.source,
          ...(policy.matchedRuleId === undefined ? {} : { matchedRuleId: policy.matchedRuleId }),
          ...(policy.matchedRuleIds === undefined ? {} : { matchedRuleIds: policy.matchedRuleIds }),
          mode: policy.mode,
          modeSource: policy.modeSource,
          evaluatedTarget: policy.target,
        }),
  };
}

export function deniedTexts(policy: PreparedApprovalPolicy): VerdictTexts {
  if (policy.source === 'hard-protection') {
    return {
      modelText:
        '本次操作未执行：该目标受强制保护，不能通过审批放行。重试无效，请换一种做法，或告知用户该操作无法执行。',
      userText: '该操作的目标受强制保护，不能通过审批放行，操作未执行。',
    };
  }
  if (policy.source === 'deny-rule') {
    return {
      modelText:
        '本次操作未执行：该操作命中了生效中的拒绝规则。重试无效，请换一种做法，或告知用户需要调整拒绝规则。',
      userText:
        '该操作命中了生效中的拒绝规则，未执行。如需放行，请在「设置 → 安全中心」调整对应规则。',
    };
  }
  return {
    modelText:
      '本次操作未执行：当前运行无法发起审批，也没有可用的长期规则或任务预批准。重试无效，请告知用户需要在能应答审批的环境中运行，或预先配置允许规则。',
    userText:
      '当前运行无法发起审批，也没有可用的长期规则或任务预批准，操作未执行。请在「设置 → 安全中心」配置允许规则，或在能处理审批请求的环境中重新运行。',
  };
}

export function allowedTexts(policy: PreparedApprovalPolicy): VerdictTexts {
  if (policy.source === 'allow-rule') {
    return sameText('该操作命中了生效中的允许规则。');
  }
  if (policy.source === 'task-preapproval') {
    return sameText('该操作已由本次任务预先批准。');
  }
  return sameText('当前审批模式允许该操作自动执行。');
}
