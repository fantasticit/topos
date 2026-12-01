import { stopBriefingCalls } from './briefing.js';
import { stopAuxiliaryService } from './auxiliary/service.js';
import { nativeLifecycleOf } from './native/lifecycle.js';
import type { WorkspaceContext } from '@topos/core';
import type { ToposHost } from './host.js';
import { hostStartupTasks } from './host-wiring.js';
import { stopStorageService } from './storage/service.js';

export async function finishHostDisposal(
  cleanups: readonly Promise<unknown>[],
  workspaces: Iterable<WorkspaceContext>,
  host: ToposHost,
): Promise<void> {
  nativeLifecycleOf(host).dispose();
  const processContext = host.process;
  const results = await Promise.allSettled([
    ...cleanups,
    ...hostStartupTasks(host),
    stopStorageService(processContext),
    stopAuxiliaryService(host),
    stopBriefingCalls(host),
  ]);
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
