import type { RunModelEvent, SessionEvent } from '@topos/core';
type RunSettledEvent = Extract<SessionEvent, { type: 'run.settled' }>;
import type { SessionRecords } from '@topos/core/observability';
import type { UsageIssue, UsageRow } from './types.js';

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : null;
}

function sourceOf(model?: RunModelEvent): UsageRow['source'] {
  const key = textOf(model?.source?.sourceKey);
  const title = textOf(model?.source?.sourceTitle);
  return key === null || title === null
    ? { key: null, title: null, provenance: 'unknown' }
    : { key, title, provenance: 'recorded' };
}

function validUsage(event: RunSettledEvent): boolean {
  return (
    event.usage != null &&
    ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].every((key) => {
      const value = event.usage[key as keyof typeof event.usage];
      return Number.isSafeInteger(value) && value >= 0;
    })
  );
}

function rowOf(
  workspaceId: string,
  sessionId: string,
  runId: string,
  model?: RunModelEvent,
  settled?: { event: RunSettledEvent; seq: number },
): UsageRow {
  const event = settled?.event;
  return {
    workspaceId,
    sessionId,
    runId,
    model: textOf(model?.model),
    profileId: textOf(model?.profileId),
    source: sourceOf(model),
    settledSeq: settled?.seq ?? null,
    settledAt:
      typeof event?.at === 'number' && Number.isFinite(event.at) && Math.abs(event.at) <= 8.64e15
        ? event.at
        : null,
    status: textOf(event?.status),
    requests: Number.isSafeInteger(event?.steps) && Number(event?.steps) >= 0 ? event!.steps : null,
    tokens:
      event === undefined || !validUsage(event)
        ? null
        : {
            runs: 1,
            inputTokens: event.usage.inputTokens,
            outputTokens: event.usage.outputTokens,
            cacheReadTokens: event.usage.cacheReadTokens,
            cacheWriteTokens: event.usage.cacheWriteTokens,
          },
    quality: 'unknown',
  };
}

function runIdOf(event: SessionEvent): string | undefined {
  return event.type === 'run.model' || event.type === 'run.settled'
    ? (textOf(event.runId) ?? undefined)
    : undefined;
}

/** 只折本日志自己执行的运行，分叉种子不是新的物理执行。 */
export function usageRowsOf(workspaceId: string, sessionId: string, records: SessionRecords) {
  const models = new Map<string, RunModelEvent>();
  const ambiguousModels = new Set<string>();
  const settled = new Map<string, { event: RunSettledEvent; seq: number }>();
  const issues: UsageIssue[] = [];
  const first = records[0]?.value;
  if (
    first?.type === 'session.forked' &&
    (!Number.isSafeInteger(first.seedCount) ||
      first.seedCount < 0 ||
      first.seedCount >= records.length)
  ) {
    return {
      rows: [],
      issues: [{ code: 'unreadable' as const, count: 1, workspaceId, sessionId }],
    };
  }
  const seedEnd = first?.type === 'session.forked' ? first.seedCount + 1 : 0;
  const runs = new Set<string>();
  for (const record of records.slice(seedEnd)) {
    const event = record.value;
    if (typeof event !== 'object' || event === null) {
      issues.push({ code: 'unreadable', count: 1, workspaceId, sessionId });
      continue;
    }
    const runId = runIdOf(event);
    if (runId === undefined) {
      continue;
    }
    runs.add(runId);
    if (event.type === 'run.model') {
      if (models.has(runId)) {
        ambiguousModels.add(runId);
        issues.push({ code: 'duplicate-conflict', count: 1, workspaceId, sessionId });
      } else {
        models.set(runId, event);
      }
    }
    if (event.type !== 'run.settled') {
      continue;
    }
    if (settled.has(runId)) {
      issues.push({ code: 'duplicate-conflict', count: 1, workspaceId, sessionId });
    } else {
      settled.set(runId, { event, seq: record.seq });
    }
  }
  // 插件按轮认领执行的一轮不是模型运行：没有 run.model、用量记 0，不进模型用量，也不算来源未知。
  const modelRuns = [...runs].filter(
    (id) => models.has(id) || settled.get(id)?.event.claimedBy === undefined,
  );
  const rows = modelRuns.map((id) =>
    rowOf(
      workspaceId,
      sessionId,
      id,
      ambiguousModels.has(id) ? undefined : models.get(id),
      settled.get(id),
    ),
  );
  for (const row of rows) {
    if (row.tokens === null) {
      issues.push({ code: 'unsettled', count: 1, workspaceId, sessionId });
    }
    if (row.source.key === null) {
      issues.push({ code: 'source-unknown', count: 1, workspaceId, sessionId });
    }
    if (row.settledAt === null) {
      issues.push({ code: 'date-unknown', count: 1, workspaceId, sessionId });
    }
    issues.push({ code: 'quality-unknown', count: 1, workspaceId, sessionId });
  }
  return { rows, issues };
}
