import { defaultWorkspaceRoot, openWorkspaceContext } from '@topos/core';
import type { ToposHost } from './host.js';
import { ensureSandboxRoot } from './sandbox-root.js';
import { workspacePromptDirs } from './workspace-prompt-dirs.js';
import { createRecommendedProjectDirectory } from './storage/directories.js';

export async function createHostWorkspace(
  host: ToposHost,
  workspaceId: string,
  name?: string,
  root?: string,
) {
  const existing = await host.process.docs.exists(
    host.process.layout.workspace(host.userId, workspaceId).manifest,
  );
  const recommended =
    !existing && root === undefined
      ? await createRecommendedProjectDirectory(host.process, host.userId, workspaceId)
      : undefined;
  const target =
    root ??
    recommended ??
    (existing ? undefined : defaultWorkspaceRoot(host.process.homedir, workspaceId));
  const workspace = await openWorkspaceContext(host.process, {
    userId: host.userId,
    workspaceId,
    ...(name === undefined ? {} : { name }),
    createIfMissing: true,
    ...(target === undefined ? {} : { root: target }),
    promptDirs: workspacePromptDirs(host),
  });
  await ensureSandboxRoot(workspace);
  return workspace;
}
