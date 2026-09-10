import type { ExternalScope } from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';

export function externalScopeFor(
  host: ToposHost,
  sessionId: string,
  workspaceId?: string,
): ExternalScope | undefined {
  const selected =
    workspaceId ?? host.sessions.get(sessionId)?.workspaceId ?? host.selectedWorkspaceId;
  return selected === null || selected === undefined
    ? undefined
    : { userId: host.userId, workspaceId: selected };
}
