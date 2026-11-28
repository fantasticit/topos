import type { PluginSessionPresentation } from '@topos/plugin-contract';
import { persistentPresentation } from './persistent-sessions.js';
import { serializeSessionOperation } from './session-operation-gate.js';
import { listSessionEntries, listWorkspaceIds } from '@topos/core';
import { isDerivedSessionId } from '@topos/core/protocol';
import type { ToposHost } from './host.js';
import type { TaskRef } from './task-metadata.js';
import { requireTaskWorkspace } from './task-metadata.js';
import { historyRecords } from './history/history-read.js';
import { readTaskTitle } from './task-title.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';
import { isSessionArchived } from './archived-sessions.js';
import { retainedByProvider } from './storage/providers.js';
import { protectionSnapshot } from './storage/protection.js';
import { preferenceError } from './preference-documents.js';
import {
  taskOrganizationOf,
  organizationDocument,
  mutateOrganization,
  writableOrganization,
  type TaskOrganization,
} from './task-organization.js';
import { assertHistoryIdle } from './history/history-preview.js';
export type InboxSection = 'attention' | 'working' | 'snoozed' | 'archived';
function snoozeState(
  org: TaskOrganization,
  facts: {
    terminal: { seq: number } | undefined;
    live: { statusRevision: number } | undefined;
    needsResponse: boolean;
    error: boolean;
    now: number;
    ownerEpoch: string;
  },
) {
  const { terminal, live, needsResponse, error, now } = facts;
  const wokeForAttention =
    org.snooze !== null &&
    ((error && (terminal?.seq ?? 0) > (org.snoozeThroughSeq ?? 0)) ||
      (needsResponse &&
        (org.snoozeOwnerEpoch !== facts.ownerEpoch ||
          (live?.statusRevision ?? 0) > (org.snoozeStatusRevision ?? -1))));
  const snoozed =
    !wokeForAttention &&
    org.snooze !== null &&
    (org.snooze.kind === 'indefinite' || Date.parse(org.snooze.at) > now);
  return { snoozed, snooze: wokeForAttention ? null : org.snooze };
}
function keepsSession(presentation?: PluginSessionPresentation): boolean {
  return presentation?.pinned === true || persistentPresentation(presentation);
}
export async function taskAttention(host: ToposHost, ref: TaskRef, now = Date.now()) {
  const { records } = await historyRecords(host, ref);
  const workspace = await host.workspaceOf(ref.workspaceId);
  const org = taskOrganizationOf(await organizationDocument(host), ref);
  const live = host.sessions.get(ref.sessionId);
  const presented = await withPluginSessionPresentation(host, {
    ...ref,
    phase: live?.phase ?? 'idle',
  });
  const terminal = [...records].reverse().find((r) => r.value.type === 'run.settled');
  const lastActivity = [...records]
    .reverse()
    .find((r) => ['user.message', 'assistant.message', 'run.settled'].includes(r.value.type));
  const activityRevision = lastActivity?.seq ?? 0;
  const needsResponse =
    host.requests.list(ref.sessionId).length > 0 || live?.phase === 'needs-input';
  const error =
    live?.phase === 'error' ||
    (terminal?.value.type === 'run.settled' && terminal.value.status === 'error');
  const running = live !== undefined && !['idle', 'error', 'needs-input'].includes(live.phase);
  const unread = activityRevision > org.readThroughActivity;
  const protection = await protectionSnapshot(host);
  const retained =
    keepsSession(presented.presentation) ||
    protection.refs.some(
      (r) => r.workspaceId === ref.workspaceId && r.sessionId === ref.sessionId,
    ) ||
    (await retainedByProvider(host, ref.workspaceId, ref.sessionId));
  const archived = await isSessionArchived(workspace, ref.sessionId);
  const { snoozed, snooze } = snoozeState(org, {
    terminal,
    live,
    needsResponse,
    error,
    now,
    ownerEpoch: host.lifecycleId,
  });
  let section: InboxSection = 'attention';
  if (archived) {
    section = 'archived';
  } else if (snoozed) {
    section = 'snoozed';
  } else if (needsResponse || error) {
    section = 'attention';
  } else if (running || (retained && !unread)) {
    section = 'working';
  }
  return {
    ref,
    tagIds: org.tagIds,
    title: await readTaskTitle(host, ref),
    activityRevision,
    ...(lastActivity !== undefined &&
    'at' in lastActivity.value &&
    typeof lastActivity.value.at === 'number'
      ? { activityAt: lastActivity.value.at }
      : {}),
    needsResponse,
    error,
    running,
    unread,
    retention: retained ? 'retained' : 'none',
    retentionKnown: protection.complete,
    section,
    snooze,
    sourcePresentation: presented.presentation,
  };
}
export async function taskAttentionSnapshot(host: ToposHost, signal?: AbortSignal) {
  const items: Awaited<ReturnType<typeof taskAttention>>[] = [];
  const incompleteWorkspaceIds: string[] = [];
  for (const workspaceId of await listWorkspaceIds(host.process, host.userId)) {
    try {
      const entries = await listSessionEntries(await host.workspaceOf(workspaceId));
      for (const entry of entries.filter((e) => !isDerivedSessionId(e.sessionId)).slice(0, 1000)) {
        signal?.throwIfAborted();
        const item = await taskAttention(host, { workspaceId, sessionId: entry.sessionId });
        if (item.sourcePresentation?.hidden !== true) {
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
export async function wakeTask(host: ToposHost, ref: TaskRef) {
  await requireTaskWorkspace(host, ref);
  return mutateOrganization(host, (doc) => {
    const value = writableOrganization(doc, ref);
    value.snooze = null;
    value.revision++;
    return value;
  });
}
export function completeInboxTask(host: ToposHost, ref: TaskRef) {
  return serializeSessionOperation(host, ref.sessionId, () => completeInboxTaskOnce(host, ref));
}
async function completeInboxTaskOnce(host: ToposHost, ref: TaskRef) {
  await host.ensureTaskSession(ref.sessionId, ref.workspaceId);
  assertHistoryIdle(host, ref);
  const attention = await taskAttention(host, ref);
  if (!attention.retentionKnown) {
    throw preferenceError('RETENTION_UNKNOWN');
  }
  if (attention.retention === 'retained') {
    await mutateOrganization(host, (doc) => {
      const value = writableOrganization(doc, ref);
      value.readThroughActivity = attention.activityRevision;
      value.snooze = null;
      value.revision++;
    });
    return { action: 'marked-read' };
  }
  await host.archiveSession(ref.sessionId);
  await wakeTask(host, ref);
  host.emitCatalog('sessions');
  return { action: 'archived' };
}
