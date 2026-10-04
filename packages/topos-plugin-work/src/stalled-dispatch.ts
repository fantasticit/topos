import type { StalledWorkDispatch } from './executors.js';
import type { WorkStore } from './types.js';

export type StalledWorkRollback =
  | { readonly kind: 'settled' }
  | { readonly kind: 'skipped'; readonly code: 'running' | 'unknown' | 'changed' }
  | { readonly kind: 'rejected'; readonly message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function runningState(stalled: StalledWorkDispatch): 'running' | 'stopped' | 'unknown' {
  if (stalled.kind === 'unregistered') {
    return 'stopped';
  }
  if (stalled.probeRunning === undefined) {
    return 'unknown';
  }
  try {
    return stalled.probeRunning() ? 'running' : 'stopped';
  } catch {
    return 'unknown';
  }
}

function runningSkip(
  stalled: StalledWorkDispatch,
): Extract<StalledWorkRollback, { kind: 'skipped' }> | undefined {
  const state = runningState(stalled);
  return state === 'stopped' ? undefined : { kind: 'skipped', code: state };
}

/** 启动停摆后的通用 CAS 回滚；状态或负责人变化时绝不覆盖新的权威结论。 */
export async function rollbackStalledWorkDispatch(
  store: WorkStore,
  stalled: StalledWorkDispatch,
): Promise<StalledWorkRollback> {
  const beforeRead = runningSkip(stalled);
  if (beforeRead !== undefined) {
    return beforeRead;
  }
  try {
    const beforeWrite = runningSkip(stalled);
    if (beforeWrite !== undefined) {
      return beforeWrite;
    }
    const result = await store.apply([
      {
        kind: 'update',
        id: stalled.item.id,
        status: 'failed',
        terminalReason: stalled.message,
        ifStatus: 'in_progress',
        ifAssignee: stalled.item.assignee,
        ifLifecycleId: stalled.item.lifecycleId ?? null,
        ifAttempt: stalled.item.attempt ?? null,
      },
    ]);
    if (!result.ok && (result.code === 'stale-write' || result.code === 'not-found')) {
      return { kind: 'skipped', code: 'changed' };
    }
    return result.ok ? { kind: 'settled' } : { kind: 'rejected', message: result.message };
  } catch (error) {
    return { kind: 'rejected', message: messageOf(error) };
  }
}
