import { type PendingRequest } from '@/platform/host/contracts/pending-request.js';
import type { AgentRequest } from '@topos/core/protocol';

export type RequestAnswer =
  | {
      readonly type: 'permission';
      readonly decision: 'allowed-once' | 'rejected' | 'cancelled';
      readonly candidateId?: string;
      readonly approvalScope?: 'workspace';
    }
  | {
      readonly type: 'input';
      readonly outcome: 'answered' | 'cancelled' | 'unavailable';
      readonly value?: string;
      readonly choiceId?: string;
      readonly choiceIds?: readonly string[];
    };

export type RequestOutcomeStatus = 'answered' | 'rejected' | 'cancelled' | 'unavailable';

export type RequestLiveStatus = 'pending' | RequestOutcomeStatus;

/**
 * 一次请求的落点：状态 **加上用户到底答了什么**。
 *
 * 此前只记状态，于是"答完之后卡片显示用户选了什么"在数据里根本表达不出来——
 * 界面能知道这一问结束了，却不知道结论是什么。
 */
export interface RequestOutcome {
  readonly status: RequestOutcomeStatus;
  /** 用户答出来的那句话。选择题里是选项文字，自由文本里是原文。审批没有这个。 */
  readonly value?: string | undefined;
  /** 选的是哪一项。只有选择题有。 */
  readonly choiceId?: string | undefined;
  readonly choiceIds?: readonly string[] | undefined;
  readonly approvalScope?: 'workspace' | undefined;
  readonly candidateId?: string | undefined;
}

/**
 * 落点的**两种形态**：老的裸状态串与带答案值的对象。
 *
 * 会话状态是活的（界面里存着、用例里写着字面量），改形状不能把老形态判成非法。
 * 写的一侧在没有答案值时仍写裸串，读的一侧一律走 `requestOutcomeOf` 归一。
 */
export type RequestOutcomeEntry = RequestOutcomeStatus | RequestOutcome;

export function requestOutcomeOf(
  entry: RequestOutcomeEntry | undefined,
): RequestOutcome | undefined {
  if (entry === undefined) {
    return undefined;
  }
  return typeof entry === 'string' ? { status: entry } : entry;
}

/**
 * 一次应答要记进落点的那几个键。
 *
 * 没有答案值的（审批、取消）只回状态，让 reducer 得以继续写裸串——形状不变的
 * 那一半就真的不变。
 */
export function answeredPartsOf(answer: RequestAnswer): {
  readonly status: RequestOutcomeStatus;
  readonly value?: string;
  readonly choiceId?: string;
  readonly choiceIds?: readonly string[];
  readonly approvalScope?: 'workspace';
  readonly candidateId?: string;
} {
  const status = requestOutcomeStatusOf(answer);
  if (answer.type === 'permission') {
    return {
      status,
      ...(answer.candidateId === undefined ? {} : { candidateId: answer.candidateId }),
      ...(answer.approvalScope === undefined ? {} : { approvalScope: answer.approvalScope }),
    };
  }
  return {
    status,
    ...(answer.value === undefined ? {} : { value: answer.value }),
    ...(answer.choiceId === undefined ? {} : { choiceId: answer.choiceId }),
    ...(answer.choiceIds === undefined ? {} : { choiceIds: answer.choiceIds }),
  };
}

export type AnswerAction =
  | { readonly kind: 'candidate'; readonly candidateId: string }
  | { readonly kind: 'allow' }
  | { readonly kind: 'allow-workspace' }
  | { readonly kind: 'reject' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'choice'; readonly choiceId: string; readonly value: string }
  | { readonly kind: 'choices'; readonly choiceIds: readonly string[]; readonly value: string }
  | { readonly kind: 'text'; readonly value: string };

export function requestStatusOf(
  row: { readonly id: string },
  ctx: {
    readonly pendingIds: readonly string[];
    readonly outcomes: Readonly<Record<string, RequestOutcomeEntry>>;
  },
): RequestLiveStatus | undefined {
  if (ctx.pendingIds.includes(row.id)) {
    return 'pending';
  }
  return requestOutcomeOf(ctx.outcomes[row.id])?.status;
}

export function requestOutcomeStatusOf(answer: RequestAnswer): RequestOutcomeStatus {
  if (answer.type === 'permission') {
    if (answer.decision === 'rejected' || answer.decision === 'cancelled') {
      return answer.decision;
    }
    return 'answered';
  }
  return answer.outcome;
}

export function answerPayloadOf(
  pending: PendingRequest,
  action: AnswerAction,
): RequestAnswer | undefined {
  const requestType = requestTypeOf(pending.request);
  if (action.kind === 'candidate') {
    if (pending.request.type !== 'permission') {
      return undefined;
    }
    const candidate = pending.request.candidates?.find((item) => item.id === action.candidateId);
    if (candidate === undefined || pending.request.violation.enforcedBy === 'kernel') {
      return undefined;
    }
    return {
      type: 'permission',
      decision: candidate.action === 'allow' ? 'allowed-once' : 'rejected',
      candidateId: candidate.id,
    };
  }
  if (action.kind === 'allow') {
    if (requestType === 'unknown') {
      return undefined;
    }
    if (pending.request.type !== 'permission') {
      return undefined;
    }
    if (pending.request.violation.enforcedBy === 'kernel') {
      return undefined;
    }
    return { type: 'permission', decision: 'allowed-once' };
  }
  if (action.kind === 'allow-workspace') {
    if (!isWorkspaceMcpApproval(pending.request)) {
      return undefined;
    }
    return { type: 'permission', decision: 'allowed-once', approvalScope: 'workspace' };
  }
  if (requestType === 'unknown') {
    if (action.kind === 'unavailable') {
      return { type: 'input', outcome: 'unavailable' };
    }
    return undefined;
  }
  if (requestType === 'permission') {
    return permissionDecisionOf(action);
  }
  return inputAnswerOf(action);
}

function isWorkspaceMcpApproval(request: AgentRequest): boolean {
  return (
    request.type === 'permission' &&
    request.violation.kind === 'host.tool' &&
    request.violation.scope === 'mcp' &&
    request.violation.enforcedBy !== 'kernel'
  );
}

function requestTypeOf(request: AgentRequest): 'permission' | 'input' | 'unknown' {
  if (request.type === 'permission' || request.type === 'input') {
    return request.type;
  }
  return 'unknown';
}

function permissionDecisionOf(action: AnswerAction): RequestAnswer | undefined {
  if (action.kind === 'reject') {
    return { type: 'permission', decision: 'rejected' };
  }
  if (action.kind === 'cancel') {
    return { type: 'permission', decision: 'cancelled' };
  }
  return undefined;
}

function inputAnswerOf(action: AnswerAction): RequestAnswer | undefined {
  if (action.kind === 'choice') {
    return {
      type: 'input',
      outcome: 'answered',
      choiceId: action.choiceId,
      value: action.value,
    };
  }
  if (action.kind === 'choices') {
    return {
      type: 'input',
      outcome: 'answered',
      choiceIds: action.choiceIds,
      value: action.value,
    };
  }
  if (action.kind === 'text') {
    return { type: 'input', outcome: 'answered', value: action.value };
  }
  if (action.kind === 'cancel' || action.kind === 'reject') {
    return { type: 'input', outcome: 'cancelled' };
  }
  return undefined;
}

export function headRequest(items: readonly PendingRequest[]): PendingRequest | undefined {
  return items[0];
}

export function withoutRequest(
  items: readonly PendingRequest[],
  id: string,
): readonly PendingRequest[] {
  return items.filter((item) => item.id !== id);
}
