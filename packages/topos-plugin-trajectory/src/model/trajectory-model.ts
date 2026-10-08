import type {
  ReplayEntry,
  ReplayToolCall,
  SessionReplay,
  SessionReplayRun,
} from '@topos/core/observability';
import { otherEntryProjectionOf } from './other-entry-projection.js';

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

function toolInventorySummary(tools: Extract<ReplayEntry, { kind: 'run-tools' }>['tools']) {
  const names = tools.slice(0, 4).map((tool) => tool.name);
  const suffix = tools.length > names.length ? ' 等' : '';
  const inventory = names.length === 0 ? '' : `：${names.join('、')}${suffix}`;
  return `本轮启用 ${String(tools.length)} 个工具${inventory}`;
}

function toolInventoryText(tools: Extract<ReplayEntry, { kind: 'run-tools' }>['tools']) {
  const heading = `本轮启用 ${String(tools.length)} 个工具`;
  const definitions = tools.map((tool) => `${tool.name}\n${tool.description.trim()}`);
  return definitions.length === 0 ? heading : [heading, ...definitions].join('\n\n');
}

/**
 * owner 解释得出来的扩展事件（G2 / U5）：只读描述里的通用字段，不认任何 owner。
 * 标题取标签（「这是哪一类事」），摘要取描述摘要、退回正文或标题，详情取文本块。
 */
function presentedRecord(
  common: { readonly id: string; readonly runKey: string; readonly sourceSeq: number },
  entry: Extract<ReplayEntry, { kind: 'presented' }>,
): TrajectoryRecord {
  const display = entry.display;
  const text = (display.blocks ?? [])
    .flatMap((block) =>
      block.kind === 'text' && block.text.trim() !== '' ? [block.text.trim()] : [],
    )
    .join('\n\n');
  const title = display.tag ?? display.title;
  const record = contextRecord(
    common,
    entry.kind,
    title,
    display.summary ?? (text === '' ? display.title : text),
    entry,
  );
  return {
    ...record,
    detail: {
      ...record.detail,
      text: text === '' ? display.title : text,
      projectionState: 'projected-extension',
      sourceMeaning: 'extension-event',
    },
  };
}

function otherRecord(
  common: { readonly id: string; readonly runKey: string; readonly sourceSeq: number },
  entry: Extract<ReplayEntry, { kind: 'other' }>,
): TrajectoryRecord {
  const projection = otherEntryProjectionOf(entry);
  const record = contextRecord(common, entry.kind, projection.title, projection.summary, entry);
  return {
    ...record,
    status: projection.status,
    detail: {
      ...record.detail,
      text: projection.text,
      projectionState: projection.projectionState,
      sourceMeaning: projection.sourceMeaning,
      ...(projection.recovery === undefined ? {} : { recovery: projection.recovery }),
    },
  };
}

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

function assistantSummaryOf(entry: Extract<ReplayEntry, { kind: 'assistant' }>): string {
  if (entry.text !== undefined && entry.text.trim() !== '') {
    return snippet(entry.text, '助手消息');
  }
  const names = entry.toolCalls.slice(0, 3).map((call) => call.name);
  if (names.length === 0) {
    return '空消息';
  }
  const suffix =
    entry.toolCalls.length > names.length ? ` 等 ${String(entry.toolCalls.length)} 个工具` : '';
  return `调用 ${names.join('、')}${suffix}`;
}

function assistantCallsOf(entry: Extract<ReplayEntry, { kind: 'assistant' }>) {
  return entry.toolCalls.map((call) => ({
    name: call.name,
    ...(call.input === undefined ? {} : { input: call.input }),
    ...(call.malformedInput === undefined ? {} : { malformedInput: call.malformedInput }),
  }));
}

function approvalInputOf(entry: Extract<ReplayEntry, { kind: 'approval-requested' }>) {
  if (entry.input !== undefined) {
    return { toolName: entry.toolName, input: entry.input };
  }
  if (entry.malformedInput !== undefined) {
    return { toolName: entry.toolName, malformedInput: entry.malformedInput };
  }
  return undefined;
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
    ...(call.at === undefined ? {} : { startedAt: call.at }),
    ...(call.durationMs === undefined ? {} : { durationMs: call.durationMs }),
    detail: {
      callId: call.callId,
      name: call.name,
      ...(call.input === undefined ? {} : { input: call.input }),
      ...(call.malformedInput === undefined ? {} : { malformedInput: call.malformedInput }),
      ...(call.outcome === undefined ? {} : { outcome: call.outcome }),
      ...(call.code === undefined ? {} : { code: call.code }),
      ...(call.outputPreview === undefined ? {} : { outputPreview: call.outputPreview }),
      ...(call.outputTruncated === undefined ? {} : { outputTruncated: call.outputTruncated }),
      ...(call.outputChars === undefined ? {} : { outputChars: call.outputChars }),
      ...(call.resultSeq === undefined ? {} : { resultSeq: call.resultSeq }),
    },
  };
}

function recordIdentity(runKey: string, entry: ReplayEntry) {
  return `${runKey}:entry:${String(entry.seq)}`;
}

type ContextEntry = Extract<
  ReplayEntry,
  {
    kind:
      | 'work'
      | 'compaction-summary'
      | 'session-started'
      | 'session-forked'
      | 'approval-resolved'
      | 'subagent-report'
      | 'member-wakeup'
      | 'notice'
      | 'compaction-lock'
      | 'presented'
      | 'other';
  }
>;

function contextEntryRecord(
  common: { readonly id: string; readonly runKey: string; readonly sourceSeq: number },
  entry: ContextEntry,
): TrajectoryRecord {
  switch (entry.kind) {
    case 'session-started':
      return contextRecord(common, entry.kind, '会话开始', '会话已开始', entry);
    case 'session-forked':
      return contextRecord(
        common,
        entry.kind,
        '会话派生',
        `从已有会话派生 · 复制 ${String(entry.seedCount)} 条记录`,
        entry,
      );
    case 'approval-resolved':
      return contextRecord(
        common,
        entry.kind,
        '审批结果',
        approvalDecisionSummary(entry.decision),
        entry,
      );
    case 'work':
      return contextRecord(common, entry.kind, '工作上下文', entry.text, entry);
    case 'compaction-summary':
      return contextRecord(common, entry.kind, '上下文摘要', entry.text, entry);
    case 'subagent-report':
      return contextRecord(common, entry.kind, '协作结果', entry.text, entry);
    case 'member-wakeup':
      return contextRecord(common, entry.kind, '协作通知', entry.text, entry);
    case 'notice':
      return contextRecord(common, entry.kind, '运行通知', entry.message, entry);
    case 'compaction-lock':
      return compactionRecord(common, entry);
    case 'presented':
      return presentedRecord(common, entry);
    case 'other': {
      return otherRecord(common, entry);
    }
  }
}

function approvalDecisionSummary(
  decision: Extract<ReplayEntry, { kind: 'approval-resolved' }>['decision'],
): string {
  switch (decision) {
    case 'allowed-once':
      return '已允许本次操作';
    case 'rejected':
      return '已拒绝本次操作';
    case 'cancelled':
      return '审批已取消';
    case 'unavailable':
      return '审批通道不可用';
  }
}

function compactionRecord(
  common: { readonly id: string; readonly runKey: string; readonly sourceSeq: number },
  entry: Extract<ReplayEntry, { kind: 'compaction-lock' }>,
): TrajectoryRecord {
  if (entry.phase === 'started') {
    const summary =
      entry.throughSeq === undefined
        ? '开始整理上下文'
        : `开始整理上下文 · 实际整理至记录 #${String(entry.throughSeq)}`;
    const record = contextRecord(common, entry.kind, '上下文整理', summary, entry);
    return entry.instruction === undefined
      ? record
      : { ...record, detail: { ...record.detail, text: entry.instruction } };
  }
  const summary =
    entry.outcome === 'completed' && entry.summarySeq !== undefined
      ? `已完成 · 摘要写入记录 #${String(entry.summarySeq)}`
      : (entry.reason ?? '上下文整理结束');
  return contextRecord(common, entry.kind, '上下文整理', summary, entry);
}

function entryRecord(runKey: string, entry: ReplayEntry): TrajectoryRecord {
  const common = {
    id: recordIdentity(runKey, entry),
    runKey,
    sourceSeq: entry.seq,
    ...(entry.at === undefined ? {} : { startedAt: entry.at }),
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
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
        summary: assistantSummaryOf(entry),
        status: 'completed',
        detail: {
          ...(entry.text === undefined ? {} : { text: entry.text }),
          ...(entry.reasoning === undefined ? {} : { reasoning: entry.reasoning }),
          ...(entry.toolCalls.length === 0 ? {} : { toolCalls: assistantCallsOf(entry) }),
        },
      };
    case 'approval-requested': {
      const input = approvalInputOf(entry);
      return {
        ...common,
        lane: 'tool',
        kind: entry.kind,
        title: '审批请求',
        summary: `${entry.toolName} · ${snippet(entry.actionSummary, '等待审批')}`,
        status: 'running',
        detail: {
          text: entry.actionSummary,
          toolName: entry.toolName,
          mode: entry.mode,
          modeSource: entry.modeSource,
          ...(input === undefined ? {} : { input }),
        },
      };
    }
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
    case 'run-tools': {
      const text = toolInventoryText(entry.tools);
      return {
        ...common,
        lane: 'input',
        kind: entry.kind,
        title: '工具清单',
        summary: toolInventorySummary(entry.tools),
        status: 'completed',
        detail: { ...entry, text },
      };
    }
    default:
      return contextEntryRecord(common, entry);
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
