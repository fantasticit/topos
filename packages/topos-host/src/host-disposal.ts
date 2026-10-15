import type { ProcessContext, WorkspaceContext } from '@topos/core';

export async function finishHostDisposal(
  cleanups: readonly Promise<unknown>[],
  workspaces: Iterable<WorkspaceContext>,
  processContext: ProcessContext,
): Promise<void> {
  const results = await Promise.allSettled(cleanups);
  for (const result of results) {
    if (result.status === 'rejected') {
      process.stderr.write(`宿主资源清理失败：${String(result.reason)}\n`);
    }
  }
  for (const workspace of workspaces) {
    workspace.dispose();
  }
  processContext.dispose();
}
