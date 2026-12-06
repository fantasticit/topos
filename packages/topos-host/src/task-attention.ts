/**
 * 任务事实快照：普通任务列表做标签筛选与「最近活动」排序要的几样事实。
 * 只读，不启动运行；插件声明为隐藏的会话不列。
 */
import { listSessionEntries, listWorkspaceIds } from '@topos/core';
import { isDerivedSessionId } from '@topos/core/protocol';
import type { ToposHost } from './host.js';
import type { TaskRef } from './task-metadata.js';
import { historyRecords } from './history/history-read.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';
import { taskOrganizationOf, organizationDocument } from './task-organization.js';

export interface TaskFact {
  readonly ref: TaskRef;
  readonly tagIds: string[];
  readonly activityRevision: number;
  readonly activityAt?: number;
  /** 用户置顶（`task-organization.ts`）。未置顶时缺席，与 `activityAt` 同一种省略法。 */
  readonly pinned?: true;
}

const ACTIVITY_TYPES = new Set(['user.message', 'assistant.message', 'run.settled']);

/** 一个任务的事实；插件把它声明为隐藏时答 `undefined`。 */
async function taskFact(host: ToposHost, ref: TaskRef): Promise<TaskFact | undefined> {
  const presented = await withPluginSessionPresentation(host, {
    ...ref,
    phase: host.sessions.get(ref.sessionId)?.phase ?? 'idle',
  });
  if (presented.presentation?.hidden === true) {
    return undefined;
  }
  const { records } = await historyRecords(host, ref);
  const org = taskOrganizationOf(await organizationDocument(host), ref);
  const lastActivity = [...records].reverse().find((r) => ACTIVITY_TYPES.has(r.value.type));
  return {
    ref,
    tagIds: org.tagIds,
    activityRevision: lastActivity?.seq ?? 0,
    ...(org.pinned ? { pinned: true as const } : {}),
    ...(lastActivity !== undefined &&
    'at' in lastActivity.value &&
    typeof lastActivity.value.at === 'number'
      ? { activityAt: lastActivity.value.at }
      : {}),
  };
}

export async function taskAttentionSnapshot(host: ToposHost, signal?: AbortSignal) {
  const items: TaskFact[] = [];
  const incompleteWorkspaceIds: string[] = [];
  for (const workspaceId of await listWorkspaceIds(host.process, host.userId)) {
    try {
      const entries = await listSessionEntries(await host.workspaceOf(workspaceId));
      for (const entry of entries.filter((e) => !isDerivedSessionId(e.sessionId)).slice(0, 1000)) {
        signal?.throwIfAborted();
        const item = await taskFact(host, { workspaceId, sessionId: entry.sessionId });
        if (item !== undefined) {
          items.push(item);
        }
      }
      if (entries.length > 1000) {
        incompleteWorkspaceIds.push(workspaceId);
      }
    } catch {
      signal?.throwIfAborted();
      incompleteWorkspaceIds.push(workspaceId);
    }
  }
  return { ownerEpoch: host.lifecycleId, items, incompleteWorkspaceIds };
}
