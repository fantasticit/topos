import type {
  ReplayEntry,
  ReplayToolCall,
  SessionReplay,
  SessionReplayRun,
} from '@topos/core/observability';

export type TrajectoryLane = 'input' | 'model' | 'tool';
export type TrajectoryStatus = 'completed' | 'error' | 'running' | 'interrupted' | 'incomplete';

export interface TrajectoryRecord {
  readonly id: string;
  readonly runKey: string;
  readonly lane: TrajectoryLane;
  readonly kind: ReplayEntry['kind'] | 'tool';
  readonly title: string;
  readonly summary: string;
  readonly status: TrajectoryStatus;
  readonly sourceSeq: number;
  readonly startedAt?: number | undefined;
  readonly durationMs?: number | undefined;
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface TrajectoryRun {
  readonly key: string;
  readonly index: number;
  readonly status: TrajectoryStatus;
  readonly steps?: number | undefined;
  readonly turns: number;
  readonly durationMs?: number | undefined;
  readonly startedAt?: number | undefined;
  readonly endedAt?: number | undefined;
  readonly recordIds: readonly string[];
  readonly warnings: readonly string[];
}

export interface TrajectoryModel {
  readonly events: number;
  readonly runs: readonly TrajectoryRun[];
  readonly records: readonly TrajectoryRecord[];
}

const snippet = (value: string | undefined, fallback: string) => {
  const normalized = value?.replace(/\s+/g, ' ').trim();
  return normalized === undefined || normalized === '' ? fallback : normalized;
};

function runStatusOf(run: SessionReplayRun): TrajectoryStatus {
  if (run.status === undefined) {
    return 'running';
  }
  if (run.status === 'ok') {
    return run.warnings.length === 0 ? 'completed' : 'incomplete';
  }
  return run.status === 'interrupted' ? 'interrupted' : 'error';
}

function toolStatusOf(call: ReplayToolCall): TrajectoryStatus {
  if (call.outcome === undefined) {
    return 'running';
  }
  return call.outcome === 'ok' ? 'completed' : 'error';
}

function toolSummaryOf(call: ReplayToolCall): string {
  if (call.outcome === undefined) {
    return '等待调用结果';
  }
  if (call.outcome === 'error') {
    return `调用失败${call.code === undefined ? '' : ` · ${call.code}`}`;
  }
  if (call.outputChars === undefined) {
    return '调用完成';
  }
  return `返回 ${String(call.outputChars)} 个字符`;
}

function toolRecord(runKey: string, call: ReplayToolCall): TrajectoryRecord {
  return {
    id: `${runKey}:tool:${call.callId}`,
    runKey,
    lane: 'tool',
    kind: 'tool',
    title: call.name,
    summary: toolSummaryOf(call),
    status: toolStatusOf(call),
    sourceSeq: call.seq,
    detail: {
      callId: call.callId,
      name: call.name,
      ...(call.input === undefined ? {} : { input: call.input }),
      ...(call.malformedInput === undefined ? {} : { malformedInput: call.malformedInput }),
      ...(call.outcome === undefined ? {} : { outcome: call.outcome }),
      ...(call.code === undefined ? {} : { code: call.code }),
      ...(call.outputChars === undefined ? {} : { outputChars: call.outputChars }),
      ...(call.resultSeq === undefined ? {} : { resultSeq: call.resultSeq }),
    },
  };
}

function recordIdentity(runKey: string, entry: ReplayEntry) {
  return `${runKey}:entry:${String(entry.seq)}`;
}

function entryRecord(runKey: string, entry: ReplayEntry): TrajectoryRecord {
  const common = {
    id: recordIdentity(runKey, entry),
    runKey,
    sourceSeq: entry.seq,
    ...(entry.at === undefined ? {} : { startedAt: entry.at }),
  };
  switch (entry.kind) {
    case 'user':
      return {
        ...common,
        lane: 'input',
        kind: entry.kind,
        title: '用户输入',
        summary: snippet(entry.text, '空消息'),
        status: 'completed',
        detail: { text: entry.text, attachments: entry.attachments },
      };
    case 'assistant':
      return {
        ...common,
        lane: 'model',
        kind: entry.kind,
        title: '助手消息',
        summary: snippet(entry.text, `${String(entry.toolCalls.length)} 次工具调用`),
        status: 'completed',
        detail: { ...(entry.text === undefined ? {} : { text: entry.text }) },
      };
    case 'orphan-tool-result':
      return {
        ...common,
        lane: 'tool',
        kind: entry.kind,
        title: entry.name,
        summary: '发现未配对的工具结果',
        status: 'incomplete',
        detail: { ...entry },
      };
    case 'system-prompt':
      return {
        ...common,
        lane: 'input',
        kind: entry.kind,
        title: '系统提示',
        summary: snippet(entry.text, '系统提示'),
        status: 'completed',
        detail: { ...entry },
      };
    case 'memory':
      return contextRecord(common, entry.kind, '记忆', entry.text, entry);
    case 'work':
      return contextRecord(common, entry.kind, '工作上下文', entry.text, entry);
    case 'compaction-summary':
      return contextRecord(common, entry.kind, '上下文摘要', entry.text, entry);
    case 'subagent-report':
      return contextRecord(common, entry.kind, '协作结果', entry.text, entry);
    case 'notice':
      return contextRecord(common, entry.kind, '运行通知', entry.message, entry);
    case 'compaction-lock':
      return contextRecord(
        common,
        entry.kind,
        '上下文整理',
        entry.phase === 'started' ? '开始整理上下文' : '上下文整理结束',
        entry,
      );
    case 'other':
      return contextRecord(common, entry.kind, '运行记录', entry.extType ?? entry.eventType, entry);
  }
}

function contextRecord(
  common: { readonly id: string; readonly runKey: string; readonly sourceSeq: number },
  kind: ReplayEntry['kind'],
  title: string,
  summary: string,
  detail: ReplayEntry,
): TrajectoryRecord {
  return {
    ...common,
    lane: 'input',
    kind,
    title,
    summary: snippet(summary, title),
    status:
      kind === 'notice' && 'level' in detail && detail.level === 'warn'
        ? 'incomplete'
        : 'completed',
    detail: Object.fromEntries(Object.entries(detail)),
  };
}

function recordsOf(runKey: string, run: SessionReplayRun): TrajectoryRecord[] {
  const records: TrajectoryRecord[] = [];
  for (const entry of run.entries) {
    records.push(entryRecord(runKey, entry));
    if (entry.kind === 'assistant') {
      records.push(...entry.toolCalls.map((call) => toolRecord(runKey, call)));
    }
  }
  return records;
}

export function trajectoryOf(replay: SessionReplay): TrajectoryModel {
  const records: TrajectoryRecord[] = [];
  const runs = replay.runs.map((run, index): TrajectoryRun => {
    const key = run.runId ?? `unassigned-${String(index + 1)}`;
    const runRecords = recordsOf(key, run);
    records.push(...runRecords);
    return {
      key,
      index,
      status: runStatusOf(run),
      turns: run.turns,
      ...(run.steps === undefined ? {} : { steps: run.steps }),
      ...(run.durationMs === undefined ? {} : { durationMs: run.durationMs }),
      ...(run.startedAt === undefined ? {} : { startedAt: run.startedAt }),
      ...(run.endedAt === undefined ? {} : { endedAt: run.endedAt }),
      recordIds: runRecords.map((record) => record.id),
      warnings: run.warnings.map((warning) => warning.issue),
    };
  });
  return { events: replay.events, runs, records };
}
