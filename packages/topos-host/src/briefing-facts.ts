import { createHash } from 'node:crypto';
import { listSessionEntries } from '@topos/core';
import type { ToposHost } from './host.js';
import { listHostSessions } from './session-list.js';
import { historyRecords } from './history/history-read.js';
import { persistentPresentation } from './persistent-sessions.js';
import { preferenceDocuments } from './preference-documents.js';

export interface BriefingFact {
  ref: string;
  workspaceId: string;
  sessionId: string;
  kind: 'working' | 'decision' | 'delivered' | 'failed';
  title: string;
  seq: number;
  statusRevision: number;
  at: number | null;
  runId?: string;
  requestIds: string[];
}
export const briefingKey = (workspaceId: string) =>
  `briefings/${encodeURIComponent(workspaceId)}.json`;
export async function briefingSnapshot(host: ToposHost, workspaceId: string, signal?: AbortSignal) {
  const workspace = await host.workspaceOf(workspaceId);
  // 独立确认来源可读，避免列表容错把不可读工作区伪装成无历史。
  await listSessionEntries(workspace);
  const sessions = await listHostSessions(host, workspaceId, { includeHidden: true });
  const candidates = sessions.filter(
    (one) => !one.presentation?.hidden || persistentPresentation(one.presentation),
  );
  const items: BriefingFact[] = [];
  const issues: { sessionId: string; code: string }[] = [];
  const saved = await preferenceDocuments(host).read(`${briefingKey(workspaceId)}.viewed`);
  const viewed = saved === null ? {} : (JSON.parse(saved) as Record<string, number>);
  for (const session of candidates.slice(0, 100)) {
    signal?.throwIfAborted();
    try {
      const fact = await factOf(host, workspaceId, session);
      if (
        fact &&
        (['working', 'decision'].includes(fact.kind) || fact.seq > (viewed[fact.sessionId] ?? 0))
      ) {
        items.push(fact);
      }
    } catch {
      signal?.throwIfAborted();
      issues.push({ sessionId: session.sessionId, code: 'unreadable' });
    }
  }
  const priority = { decision: 0, failed: 1, working: 2, delivered: 3 };
  items.sort((a, b) => priority[a.kind] - priority[b.kind] || (b.at ?? 0) - (a.at ?? 0));
  const revision = createHash('sha256')
    .update(JSON.stringify([items, issues, candidates.length]))
    .digest('hex');
  return {
    workspaceId,
    revision,
    items,
    issues,
    total: candidates.length,
    scanned: Math.min(100, candidates.length),
    truncated: candidates.length > 100,
  };
}
async function factOf(
  host: ToposHost,
  workspaceId: string,
  session: Awaited<ReturnType<typeof listHostSessions>>[number],
): Promise<BriefingFact | undefined> {
  const { records } = await historyRecords(host, { workspaceId, sessionId: session.sessionId });
  const last = records.at(-1);
  const terminal = [...records].reverse().find((r) => r.value.type === 'run.settled');
  const terminalIndex = terminal ? records.indexOf(terminal) : -1;
  const value = terminal?.value;
  const requestIds = host.requests.list(session.sessionId).map((one) => one.id);
  const kind = kindOf(
    session.phase,
    requestIds.length,
    records,
    terminalIndex,
    host.sessions.get(session.sessionId)?.lastStatus?.stopped === true,
  );
  if (!kind) {
    return undefined;
  }
  // 首次查看只纳入最近七天终态；未知时间保留，明确显示未知。
  const at = last && 'at' in last.value && typeof last.value.at === 'number' ? last.value.at : null;
  if (at !== null && at < Date.now() - 7 * 86400000 && ['delivered', 'failed'].includes(kind)) {
    return undefined;
  }
  return {
    ref: JSON.stringify([
      workspaceId,
      session.sessionId,
      terminal?.seq ?? last?.seq ?? 0,
      session.statusRevision ?? 0,
      requestIds,
    ]),
    workspaceId,
    sessionId: session.sessionId,
    kind,
    title: (session.title ?? '未命名任务').slice(0, 200),
    seq: last?.seq ?? 0,
    statusRevision: session.statusRevision ?? 0,
    at,
    ...(session.run?.runId || (value?.type === 'run.settled' && value.runId)
      ? { runId: session.run?.runId ?? (value as { runId: string }).runId }
      : {}),
    requestIds,
  };
}
export async function acknowledgeBriefing(host: ToposHost, workspaceId: string, revision: string) {
  const current = await briefingSnapshot(host, workspaceId);
  if (current.revision !== revision) {
    return { accepted: false };
  }
  const docs = preferenceDocuments(host);
  const key = `${briefingKey(workspaceId)}.viewed`;
  const raw = await docs.read(key);
  const viewed = raw === null ? {} : (JSON.parse(raw) as Record<string, number>);
  for (const fact of current.items) {
    viewed[fact.sessionId] = fact.seq;
  }
  await docs.write(key, JSON.stringify(viewed));
  return { accepted: true };
}

function kindOf(
  phase: string,
  requests: number,
  records: Awaited<ReturnType<typeof historyRecords>>['records'],
  terminalIndex: number,
  stopped: boolean,
): BriefingFact['kind'] | undefined {
  const value = records[terminalIndex]?.value;
  let kind: BriefingFact['kind'] | undefined;
  if (phase === 'needs-input' || requests) {
    kind = 'decision';
  } else if (['running', 'queued'].includes(phase)) {
    kind = 'working';
  } else if (phase === 'error') {
    kind = 'failed';
  } else if (value?.type === 'run.settled') {
    const prior = records
      .slice(0, terminalIndex)
      .reverse()
      .find((r) => r.value.type === 'run.settled');
    const previous = prior ? records.indexOf(prior) : -1;
    const output = records
      .slice(previous + 1, terminalIndex)
      .some((r) => r.value.type === 'assistant.message' && Boolean(r.value.text?.trim()));
    if (value.status === 'error') {
      kind = 'failed';
    }
    if (value.status === 'ok' && output && !stopped) {
      kind = 'delivered';
    }
  }
  return kind;
}
