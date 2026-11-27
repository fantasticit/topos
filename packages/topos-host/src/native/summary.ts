import type { ToposHost } from '../host.js';
import { taskStatusSnapshot } from '../task-status.js';
import { queryUsage } from '../usage/query.js';
import { usageQueryOf } from '../usage/filter.js';
import { nativeLifecycleOf } from './lifecycle.js';

/** 用量 owner 的公开查询是唯一事实源；外部余额没有本机替身。 */
export async function desktopSummary(host: ToposHost, timeZone: string, signal?: AbortSignal) {
  const query = usageQueryOf({ range: 'today', timeZone, pageSize: 1 });
  const [tasks, usage] = await Promise.allSettled([
    taskStatusSnapshot(host),
    queryUsage(host, query, signal),
  ]);
  signal?.throwIfAborted();
  const privacy = (await import('../desktop-privacy-rpc.js')).handleDesktopPrivacy(
    host,
    'desktop.privacy.read',
    {},
  );
  const covered = 'phase' in privacy && privacy.phase === 'covered';
  const usageValue = usage.status === 'fulfilled' ? usage.value : null;
  let state = 'unavailable';
  if (usageValue !== null) {
    state = usageValue.rows.length === 0 ? 'empty' : 'ready';
    const incomplete = usageValue.issues.some((issue) =>
      ['unreadable', 'unsettled', 'date-unknown', 'duplicate-conflict'].includes(issue.code),
    );
    if (incomplete || (usageValue.rows.length > 0 && usageValue.totals.runs === 0)) {
      state = 'partial';
    }
  }
  return {
    epoch: nativeLifecycleOf(host).epoch,
    observedAt: Date.now(),
    timeZone,
    external: 'disconnected',
    covered,
    tasks: covered || tasks.status !== 'fulfilled' ? [] : tasks.value.items,
    taskCoverage: tasks.status === 'fulfilled' ? tasks.value.incompleteWorkspaceIds : null,
    usage: {
      state: covered ? 'hidden' : state,
      tokens:
        covered || usageValue === null || usageValue.totals.runs === 0 ? null : usageValue.totals,
      issues: covered ? [] : (usageValue?.issues ?? []),
      generatedAt: usageValue?.generatedAt ?? null,
    },
  };
}
