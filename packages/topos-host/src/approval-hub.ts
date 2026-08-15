import type { ApprovalDecision, PermissionAnswer, PermissionRequest } from '@topos/core';

export interface PendingApproval {
  readonly sessionId: string;
  readonly approvalId: string;
  readonly request: PermissionRequest;
  readonly resolve: (answer: PermissionAnswer) => void;
}

export function createApprovalHub(): ApprovalHub {
  return new ApprovalHub();
}

export class ApprovalHub {
  private readonly pending = new Map<string, PendingApproval>();

  responderFor(
    sessionId: string,
  ): (request: PermissionRequest, approvalId: string) => Promise<PermissionAnswer> {
    return (request, approvalId) =>
      new Promise((resolve) => {
        this.pending.set(approvalId, { sessionId, approvalId, request, resolve });
      });
  }

  list(sessionId: string): readonly PermissionRequest[] {
    return [...this.pending.values()]
      .filter((item) => item.sessionId === sessionId)
      .map((item) => item.request);
  }

  answer(approvalId: string, sessionId: string, decision: ApprovalDecision): boolean {
    const pending = this.pending.get(approvalId);
    if (pending === undefined || pending.sessionId !== sessionId) {
      return false;
    }
    this.pending.delete(approvalId);
    pending.resolve({ type: 'permission', decision, approvalId });
    return true;
  }

  ownerOf(approvalId: string): string | undefined {
    return this.pending.get(approvalId)?.sessionId;
  }
}
