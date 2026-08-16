import type { AgentRequest } from '@topos/core/protocol';

export interface PendingRequest {
  readonly id: string;
  readonly request: AgentRequest;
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
