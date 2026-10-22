import { openWorkspaceContext, type WorkspaceContext } from '@topos/core';

import type { ToposHost } from './host.js';
import { workspacePromptDirs } from './workspace-prompt-dirs.js';
import { openHostPluginWorkspaceScope } from './plugin-data-scopes.js';
import { restoreSandboxRoot } from './sandbox-root.js';

export async function workspaceContextForHost(
  host: ToposHost,
  workspaces: Map<string, WorkspaceContext>,
  workspaceId: string,
): Promise<WorkspaceContext> {
  const cached = workspaces.get(workspaceId);
  if (cached !== undefined && !cached.disposed) {
    await restoreSandboxRoot(cached);
    await openHostPluginWorkspaceScope(host, workspaceId);
    return cached;
  }
  const workspace = await openWorkspaceContext(host.process, {
    userId: host.userId,
    workspaceId,
    promptDirs: workspacePromptDirs(host),
  });
  await restoreSandboxRoot(workspace);
  workspaces.set(workspaceId, workspace);
  await openHostPluginWorkspaceScope(host, workspaceId);
  return workspace;
}
