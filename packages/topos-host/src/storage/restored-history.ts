import type { WorkspaceContext } from '@topos/core';
import type { ToposHost } from '../host.js';
import { storageKey } from './preferences.js';
import { HostError } from '../errors.js';
export async function rememberHistoryRestoration(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<void> {
  await workspace.process.docs.write(
    storageKey(workspace.userId, 'restored', workspace.workspaceId, `${sessionId}.json`),
    JSON.stringify({ restoredAt: Date.now() }),
  );
}
export async function historyRestoredAt(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<number> {
  const raw = await host.process.docs.read(
    storageKey(host.userId, 'restored', workspaceId, `${sessionId}.json`),
  );
  if (raw === null) {
    return 0;
  }
  const value = JSON.parse(raw) as { restoredAt: unknown };
  if (
    typeof value.restoredAt !== 'number' ||
    !Number.isFinite(value.restoredAt) ||
    value.restoredAt < 0
  ) {
    throw new HostError('STORAGE_CORRUPT', '任务恢复时间无法核对，已保留历史。');
  }
  return value.restoredAt;
}
