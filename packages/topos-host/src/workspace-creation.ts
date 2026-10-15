import { defaultWorkspaceRoot, openWorkspaceContext } from '@topos/core';
import type { ToposHost } from './host.js';
import { ensureSandboxRoot } from './sandbox-root.js';
import { workspacePromptDirs } from './workspace-prompt-dirs.js';

export async function createHostWorkspace(
  host: ToposHost,
  workspaceId: string,
  name?: string,
  root?: string,
) {
  const target = root ?? defaultWorkspaceRoot(host.process.homedir, workspaceId);
  const workspace = await openWorkspaceContext(host.process, {
    userId: host.userId,
    workspaceId,
    ...(name === undefined ? {} : { name }),
    createIfMissing: true,
    root: target,
    promptDirs: workspacePromptDirs(host),
  });
  await ensureSandboxRoot(workspace);
  return workspace;
}
