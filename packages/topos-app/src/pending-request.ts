import type { AgentRequest } from '@topos/core/protocol';

export interface PendingRequest {
  readonly id: string;
  readonly request: AgentRequest;
}

export type RequestAnswer =
  | { readonly type: 'permission'; readonly decision: 'allowed-once' | 'rejected' | 'cancelled' }
  | {
      readonly type: 'input';
      readonly outcome: 'answered' | 'cancelled' | 'unavailable';
      readonly value?: string;
      readonly choiceId?: string;
    };

export type RequestOutcomeStatus = 'answered' | 'rejected' | 'cancelled' | 'unavailable';

export type RequestLiveStatus = 'pending' | RequestOutcomeStatus;

export type AnswerAction =
  | { readonly kind: 'allow' }
  | { readonly kind: 'reject' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'choice'; readonly choiceId: string; readonly value: string }
  | { readonly kind: 'text'; readonly value: string };

export function requestStatusOf(
  row: { readonly id: string },
  ctx: {
    readonly pendingIds: readonly string[];
    readonly outcomes: Readonly<Record<string, RequestOutcomeStatus>>;
  },
): RequestLiveStatus | undefined {
  if (ctx.pendingIds.includes(row.id)) {
    return 'pending';
  }
  return ctx.outcomes[row.id];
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

export function pendingRequestsOf(value: unknown): readonly PendingRequest[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((row) => {
    if (typeof row !== 'object' || row === null) {
      return [];
    }
    const item = row as { id?: unknown; request?: unknown };
    if (typeof item.id !== 'string' || item.id === '') {
      return [];
    }
    if (typeof item.request !== 'object' || item.request === null) {
      return [];
    }
    const request = item.request as { type?: unknown };
    if (typeof request.type !== 'string' || request.type === '') {
      return [];
    }
    return [{ id: item.id, request: item.request as AgentRequest }];
  });
}
