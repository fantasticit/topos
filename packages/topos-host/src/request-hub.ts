import {
  UNKNOWN_REQUEST_TYPE,
  type AgentRequest,
  type ApprovalDecision,
  type InputOutcome,
  type InputRequest,
  type PermissionAnswer,
  type PermissionRequest,
} from '@topos/core';

export interface PendingRequest {
  readonly id: string;
  readonly sessionId: string;
  readonly request: AgentRequest;
}

export type RequestAnswer =
  | {
      readonly type: 'permission';
      readonly decision: ApprovalDecision;
      readonly candidateId?: string;
      readonly approvalScope?: 'workspace';
    }
  | {
      readonly type: 'input';
      readonly outcome: InputOutcome;
      readonly value?: string;
      readonly choiceId?: string;
    };

interface Slot {
  readonly sessionId: string;
  readonly id: string;
  readonly request: AgentRequest;
  readonly resolve: (value: unknown) => void;
}

export function createRequestHub(): RequestHub {
  return new RequestHub();
}

export class RequestHub {
  private readonly pending = new Map<string, Slot>();

  parkPermission(
    sessionId: string,
    id: string,
    request: PermissionRequest,
  ): Promise<PermissionAnswer> {
    return this.park(sessionId, id, request);
  }

  parkInput(
    sessionId: string,
    id: string,
    request: InputRequest,
  ): Promise<{
    readonly outcome: InputOutcome;
    readonly value?: string;
    readonly choiceId?: string;
  }> {
    return this.park(sessionId, id, request);
  }

  answer(sessionId: string, id: string, payload: RequestAnswer): boolean {
    const slot = this.pending.get(id);
    if (slot === undefined || slot.sessionId !== sessionId) {
      return false;
    }
    if (!payloadMatches(slot.request, payload)) {
      return false;
    }
    this.pending.delete(id);
    slot.resolve(resolvedOf(id, payload));
    return true;
  }

  get(id: string): PendingRequest | undefined {
    const slot = this.pending.get(id);
    if (slot === undefined) {
      return undefined;
    }
    return viewOf(slot);
  }

  list(sessionId: string): readonly PendingRequest[] {
    return [...this.pending.values()].filter((slot) => slot.sessionId === sessionId).map(viewOf);
  }

  /**
   * 这次运行已经没人接槽了：把还停着的提问/审批一律按取消兑现。
   *
   * 不问这一手，超时或进程收场之后槽还挂在 Map 里，界面上的作答卡点下去
   * `session.answer` 得到 `ok: false`，关也关不掉、答也答不进去。
   */
  dropSession(sessionId: string): void {
    for (const slot of [...this.pending.values()]) {
      if (slot.sessionId !== sessionId) {
        continue;
      }
      this.pending.delete(slot.id);
      if (slot.request.type === 'permission') {
        slot.resolve({ type: 'permission', decision: 'cancelled', approvalId: slot.id });
        continue;
      }
      slot.resolve({ outcome: 'cancelled' });
    }
  }

  private park<T>(sessionId: string, id: string, request: AgentRequest): Promise<T> {
    return new Promise((resolve) => {
      this.pending.set(id, {
        sessionId,
        id,
        request,
        resolve: resolve as (value: unknown) => void,
      });
    });
  }
}

function viewOf(slot: Slot): PendingRequest {
  return { id: slot.id, sessionId: slot.sessionId, request: slot.request };
}

function payloadMatches(request: AgentRequest, payload: RequestAnswer): boolean {
  if (request.type === UNKNOWN_REQUEST_TYPE) {
    return payload.type === 'input';
  }
  return payload.type === request.type;
}

function resolvedOf(id: string, payload: RequestAnswer): unknown {
  if (payload.type === 'permission') {
    return {
      type: 'permission',
      decision: payload.decision,
      approvalId: id,
      ...(payload.candidateId === undefined ? {} : { candidateId: payload.candidateId }),
      ...(payload.approvalScope === undefined ? {} : { approvalScope: payload.approvalScope }),
    };
  }
  return {
    outcome: payload.outcome,
    ...(payload.value === undefined ? {} : { value: payload.value }),
    ...(payload.choiceId === undefined ? {} : { choiceId: payload.choiceId }),
  };
}
