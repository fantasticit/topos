import { randomUUID } from 'node:crypto';
import { listWorkspaceIds, openSessionLog } from '@topos/core';
import type { ToposHost } from './host.js';
import { listHostSessions } from './session-list.js';
import type { SessionPhase } from './types.js';

export type TaskOutcome = 'completed' | 'failed' | 'stopped';
export function projectTaskStatus(input: {
  phase: SessionPhase;
  outcome?: TaskOutcome;
}): SessionPhase | TaskOutcome {
  if (input.phase === 'error') {
    return 'failed';
  }
  return input.phase === 'idle' ? (input.outcome ?? 'idle') : input.phase;
}
export interface TaskStatusItem {
  workspaceId: string;
  sessionId: string;
  title?: string;
  phase: SessionPhase;
  state: SessionPhase | TaskOutcome;
  statusRevision: number;
  runId?: string;
}
export interface TaskStatusSnapshot {
  epoch: string;
  revision: number;
  connected: boolean;
  incompleteWorkspaceIds: string[];
  items: TaskStatusItem[];
}
const cursors = new WeakMap<ToposHost, { epoch: string; revision: number; digest: string }>();
const outcomes = new WeakMap<ToposHost, Map<string, { seq: number; outcome?: TaskOutcome }>>();

/** 临时适配既有持久终态；公共终态可用后由其公共终态事实替代。 */
async function outcomeOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<TaskOutcome | undefined> {
  const record = host.sessions.get(sessionId);
  if (record?.workspaceId === workspaceId && record.lastStatus?.stopped === true) {
    return 'stopped';
  }
  const workspace = await host.workspaceOf(workspaceId);
  const cache = outcomes.get(host) ?? new Map<string, { seq: number; outcome?: TaskOutcome }>();
  outcomes.set(host, cache);
  const key = JSON.stringify([workspaceId, sessionId]);
  const previous = cache.get(key);
  let seq = previous?.seq ?? 0;
  let outcome = previous?.outcome;
  for await (const stored of openSessionLog({ store: workspace.events, sessionId }).read(seq)) {
    seq = stored.seq;
    if (stored.value.type === 'run.settled') {
      const status = stored.value.status;
      outcome = 'failed';
      if (status === 'ok') {
        outcome = 'completed';
      }
      if (status === 'interrupted') {
        outcome = 'stopped';
      }
    }
  }
  cache.set(key, { seq, ...(outcome === undefined ? {} : { outcome }) });
  return outcome;
}
export async function taskStatusSnapshot(host: ToposHost): Promise<TaskStatusSnapshot> {
  const items: TaskStatusItem[] = [];
  const incompleteWorkspaceIds: string[] = [];
  const workspaceIds = new Set(await listWorkspaceIds(host.process, host.userId));
  for (const live of host.sessions.list()) {
    workspaceIds.add(live.workspaceId);
  }
  for (const workspaceId of [...workspaceIds].sort()) {
    try {
      for (const session of await listHostSessions(host, workspaceId, { includeHidden: true })) {
        const outcome =
          session.phase === 'idle'
            ? await outcomeOf(host, workspaceId, session.sessionId)
            : undefined;
        items.push({
          workspaceId,
          sessionId: session.sessionId,
          phase: session.phase,
          state: projectTaskStatus({
            phase: session.phase,
            ...(outcome === undefined ? {} : { outcome }),
          }),
          statusRevision: session.statusRevision ?? 0,
          ...(session.title === undefined ? {} : { title: session.title }),
          ...(session.run === undefined ? {} : { runId: session.run.runId }),
        });
      }
    } catch {
      incompleteWorkspaceIds.push(workspaceId);
    }
  }
  const previous = cursors.get(host) ?? { epoch: randomUUID(), revision: 0, digest: '' };
  const digest = JSON.stringify([items, incompleteWorkspaceIds]);
  const revision = previous.revision + Number(previous.digest !== digest);
  cursors.set(host, { ...previous, revision, digest });
  return { epoch: previous.epoch, revision, connected: true, incompleteWorkspaceIds, items };
}
