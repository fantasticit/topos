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
 *  - `userText` 进安全审计记录给人（`control/rules/user-facing-copy.md`）：发生了什么、为什么、接下来做什么。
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
    '本次操作未执行：审批请求在时限内没有得到处理。重试无效，请告知用户在对话中再次提出该请求，并在审批卡片出现时及时处理。',
  userText:
    '审批请求在时限内没有得到处理，已按拒绝处理，操作未执行。如仍需执行，请在对话中再次提出该请求，并在审批卡片出现时及时处理。',
};

export const SEND_FAILED: Verdict = {
  decision: 'rejected',
  cause: 'send-failed',
  modelText:
    '本次操作未执行：审批请求未能送达用户。重试无效，请告知用户重新打开应用后再次提出该请求。',
  userText:
    '审批请求未能显示到对话中，已按拒绝处理，操作未执行。请退出并重新打开应用，然后在对话中再次提出该请求。',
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
    '本次操作未执行：当前运行无法向用户发起审批。重试无效，请告知用户在对话中直接运行该任务，或预先添加允许规则。',
  userText:
    '当前运行无法向您发起审批，操作未执行。请在对话中直接运行该任务，或在「设置 → 安全中心 → 审批规则」中添加允许规则。',
};

export const MISMATCHED: Verdict = {
  decision: 'rejected',
  cause: 'mismatched',
  modelText:
    '本次操作未执行：收到的审批结果与本次请求不对应。重试无效，请告知用户在对话中再次提出该请求。',
  userText:
    '收到的审批结果与本次请求不对应，已按拒绝处理，操作未执行。如仍需执行，请在对话中再次提出该请求。',
};

const ANSWERED_TEXTS: Readonly<Record<ApprovalDecision, VerdictTexts>> = {
  'allowed-once': { modelText: '用户允许了本次操作。', userText: '您允许了本次操作。' },
  rejected: {
    modelText:
      '本次操作未执行：用户拒绝了该操作。重试无效，请换一种不触碰该边界的做法，或告知用户为什么必须如此。',
    userText: '您拒绝了该操作，操作未执行。',
  },
  cancelled: {
    modelText: '本次操作未执行：用户取消了本次审批。重试无效，请询问用户接下来怎么做。',
    userText: '您取消了本次审批，操作未执行。',
  },
  /*
   * `unavailable` 的应答来自客户端本身（例如以非交互方式运行的命令行）：它声明自己
   * 当场处理不了审批，不是用户做的决定。
   */
  unavailable: {
    modelText:
      '本次操作未执行：当前客户端无法处理审批请求。重试无效，请告知用户在桌面应用或交互式命令行中再次提出该请求。',
    userText:
      '当前客户端无法处理审批请求（例如以非交互方式运行的命令行），操作未执行。请在桌面应用或交互式命令行中再次提出该请求。',
  },
};

export function answeredVerdict(answer: PermissionAnswer): Verdict {
  const texts = ANSWERED_TEXTS[answer.decision];
  // 应答时附的说明：两份文字都在固定句之后带上它。
  const note = answer.reason?.trim();
  return {
    decision: answer.decision,
    cause: 'answered',
    modelText: note ? `${texts.modelText}应答说明：${note}` : texts.modelText,
    userText: note ? `${texts.userText}说明：${note}` : texts.userText,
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
        '本次操作未执行：该目标受系统保护，不能通过审批放行。重试无效，请换一种做法，或告知用户该操作无法执行。',
      userText: '该操作的目标受系统保护，任务不能修改它，操作未执行。',
    };
  }
  if (policy.source === 'mode-policy') {
    // 模式策略只在「只认人工单次放行」且执行方为只读时判拒（`approval-policy.ts` 的 userOnceDecision）。
    // 不新增文字：复用已获批的诊断措辞（应用诊断视图 `read-only-mode` 那一句），结构化原因在 decisionSource。
    return sameText('本次运行为只读模式，禁止写入');
  }
  if (policy.source === 'deny-rule') {
    return {
      modelText:
        '本次操作未执行：该操作命中了生效中的拒绝规则。重试无效，请换一种做法，或告知用户需要调整拒绝规则。',
      userText:
        '该操作命中了已启用的拒绝规则，未执行。如需放行，请在「设置 → 安全中心 → 审批规则」中停用或修改该规则。',
    };
  }
  return {
    modelText:
      '本次操作未执行：当前运行无法向用户发起审批，也没有可用的允许规则或任务预先批准。重试无效，请告知用户在对话中直接运行该任务，或预先添加允许规则。',
    userText:
      '当前运行无法向您发起审批，也没有可用的允许规则或任务预先批准，操作未执行。请在对话中直接运行该任务，或在「设置 → 安全中心 → 审批规则」中添加允许规则。',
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
