import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';

export function archivedSessionKey(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(workspace.scope.paths.sessions, sessionId, 'archived');
}

export async function markSessionArchived(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<void> {
  await workspace.process.docs.write(archivedSessionKey(workspace, sessionId), '1');
}

export async function isSessionArchived(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<boolean> {
  return workspace.process.docs.exists(archivedSessionKey(workspace, sessionId));
}
