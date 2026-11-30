/** 通用视图只改派生表示；来源、角色、事务和旧摘要屏障始终可核验。 */
import type { StoredRecord } from '../store/types.js';
import type { ModelHistory } from './derive.js';
import {
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
} from './projection-materialization.js';
import { matchesAudience, projectionFor } from './source-projection.js';
import { userReceiptOf, segmentReceiptOf } from './source-receipts.js';
import { closedToolResultSeqs } from './tool-output-receipts.js';
import type { SessionEvent } from './types.js';
import type { SourceRef, ViewCommitEvent, ViewEdit } from './view-types.js';

export class ViewCommitError extends Error {
  constructor(
    readonly code: 'STALE_BASE' | 'INVALID_VIEW',
    message: string,
  ) {
    super(message);
    this.name = 'ViewCommitError';
  }
}
function reject(): never {
  throw new ViewCommitError('INVALID_VIEW', '工作集来源、交互保护或编辑表示不合法。');
}

/** 从最近一次明确结束之后的首个用户输入保护整个当前交互。 */
export function currentInteractionStart(records: readonly StoredRecord<SessionEvent>[]): number {
  let start = Infinity;
  for (const { seq, value } of records) {
    if (value.type === 'user.message' && start === Infinity) {
      start = seq;
    }
    if (value.type === 'run.settled') {
      start = Infinity;
    }
    if (value.type === 'assistant.message' && !value.toolCalls?.length) {
      start = Infinity;
    }
  }
  return start;
}

export function sourceRefOf(record: StoredRecord<SessionEvent>): SourceRef {
  return { seq: record.seq, digest: canonicalSessionEventDigest(record.value) };
}

export function isInheritedView(
  record: StoredRecord<SessionEvent>,
  records: readonly StoredRecord<SessionEvent>[],
): boolean {
  const first = records[0]?.value;
  if (first?.type !== 'session.forked') {
    return false;
  }
  if (record.value.type !== 'session.view-commit') {
    return false;
  }
  return record.seq <= first.seedCount + 1 && record.value.baseThroughSeq !== record.seq - 1;
}

function assertHeader(event: ViewCommitEvent, tail: number, sessionId: string): void {
  if (event.baseThroughSeq !== tail) {
    throw new ViewCommitError('STALE_BASE', '工作集草案的来源水位已更新。');
  }
  if (event.version !== 1 || event.sourceSessionId !== sessionId) {
    reject();
  }
  if (!Array.isArray(event.edits) || event.edits.length === 0) {
    reject();
  }
  if (
    event.audience !== undefined &&
    (event.audience === null ||
      Array.isArray(event.audience) ||
      Object.values(event.audience).some((value) => typeof value !== 'string'))
  ) {
    reject();
  }
}

function assertArchive(edit: ViewEdit): void {
  if (edit.kind === 'restore') {
    return;
  }
  const ref = edit.archive;
  if (typeof ref?.locator !== 'string' || ref.locator.length === 0) {
    reject();
  }
  if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0) {
    reject();
  }
}

function assertSummary(edit: Extract<ViewEdit, { kind: 'segment' }>): void {
  if (edit.text !== segmentReceiptOf(edit.sources, edit.archive, edit.summary)) {
    reject();
  }
  if (edit.summary === undefined) {
    return;
  }
  const summary = edit.summary;
  if (summary.strategy !== 'raw-segment' || summary.depth !== 1) {
    reject();
  }
  const keys = ['historicalGoal', 'decisions', 'observations', 'assumptions'];
  if (!summary.facts || Object.keys(summary.facts).some((key) => !keys.includes(key))) {
    reject();
  }
  if (typeof summary.facts.historicalGoal !== 'string') {
    reject();
  }
  for (const key of ['decisions', 'observations', 'assumptions'] as const) {
    const values = summary.facts[key];
    if (!Array.isArray(values) || values.some((value) => typeof value !== 'string')) {
      reject();
    }
  }
}

function assertClosedCoverage(
  edit: ViewEdit,
  records: readonly StoredRecord<SessionEvent>[],
): void {
  if (edit.kind !== 'segment' && edit.kind !== 'restore') {
    return;
  }
  const selected = new Set(edit.sources.map((source) => source.seq));
  const closed = closedToolResultSeqs(records);
  const calls = new Map<string, number>();
  const results = new Map<string, number>();
  for (const { seq, value } of records) {
    if (value.type === 'assistant.message') {
      for (const call of value.toolCalls ?? []) {
        calls.set(call.callId, seq);
      }
    } else if (value.type === 'tool.result') {
      results.set(value.callId, seq);
    }
  }
  for (const { seq, value } of records) {
    if (!selected.has(seq)) {
      continue;
    }
    if (value.type === 'assistant.message') {
      for (const call of value.toolCalls ?? []) {
        const result = results.get(call.callId);
        if (result === undefined || !closed.has(result) || !selected.has(result)) {
          reject();
        }
      }
    } else if (value.type === 'tool.result') {
      const call = calls.get(value.callId);
      if (call === undefined || !selected.has(call) || !closed.has(seq)) {
        reject();
      }
    }
  }
}

function assertResidentSource(ref: SourceRef, edit: ViewEdit, history: ModelHistory): void {
  if (edit.kind !== 'map') {
    const covered = history.messages.some((message) =>
      (history.coverage?.get(message.origin.seq) ?? [message.origin.seq]).includes(ref.seq),
    );
    if (!covered) {
      reject();
    }
  }
}

function assertUserSource(edit: ViewEdit, record: StoredRecord<SessionEvent>): void {
  if (edit.kind === 'user') {
    if (record.value.type !== 'user.message' || edit.sources.length !== 1) {
      reject();
    }
    if (edit.text !== userReceiptOf({ seq: record.seq, value: record.value }, edit.archive)) {
      reject();
    }
    if (edit.length !== record.value.text.length) {
      reject();
    }
    if (edit.archive.bytes !== new TextEncoder().encode(record.value.text).byteLength) {
      reject();
    }
  }
}

function assertTarget(
  ref: SourceRef,
  edit: ViewEdit,
  state: {
    original: ReadonlyMap<number, StoredRecord<SessionEvent>>;
    materialized: ReturnType<typeof inspectProjectionMaterialization>;
    edited: Set<number>;
    start: number;
    event: ViewCommitEvent;
    history: ModelHistory;
  },
): void {
  const { original, materialized, edited, start, event, history } = state;
  assertResidentSource(ref, edit, history);
  const record = original.get(ref.seq);
  if (!record || canonicalSessionEventDigest(record.value) !== ref.digest) {
    reject();
  }
  if (edited.has(ref.seq) && edit.kind !== 'map') {
    reject();
  }
  const projection = projectionFor(record.value, materialized.modelByTarget.get(ref.seq));
  if (!projection || projection.kind === 'system' || projection.kind === 'replace') {
    reject();
  }
  if (
    !matchesAudience(projection, event.audience === undefined ? {} : { audience: event.audience })
  ) {
    reject();
  }
  if (edit.kind === 'map') {
    return;
  }
  edited.add(ref.seq);
  if (edit.kind !== 'restore' && ref.seq >= start) {
    reject();
  }
  assertUserSource(edit, record);
  if (edit.kind === 'segment' && record.value.type === 'user.message') {
    reject();
  }
}

/** 写入者和投影器共同调用，不能只依赖候选策略自律。 */
export function validateViewCommit(
  event: ViewCommitEvent,
  records: readonly StoredRecord<SessionEvent>[],
  sessionId: string,
  history: ModelHistory,
): void {
  assertHeader(event, records.at(-1)?.seq ?? 0, sessionId);
  const original = new Map(records.map((record) => [record.seq, record]));
  const materialized = inspectProjectionMaterialization(records);
  const start = currentInteractionStart(records);
  const edited = new Set<number>();
  for (const edit of event.edits) {
    if (!Array.isArray(edit.sources) || edit.sources.length === 0) {
      reject();
    }
    if (!['user', 'segment', 'restore', 'map'].includes(edit.kind)) {
      reject();
    }
    let previous = 0;
    for (const source of edit.sources) {
      if (!Number.isSafeInteger(source.seq) || source.seq <= previous) {
        reject();
      }
      previous = source.seq;
    }
    if (edit.kind !== 'map') {
      const selected = new Set(edit.sources.map((ref) => ref.seq));
      for (const coverage of history.coverage?.values() ?? []) {
        if (
          coverage.some((seq) => selected.has(seq)) &&
          !coverage.every((seq) => selected.has(seq))
        ) {
          reject();
        }
      }
    }
    assertArchive(edit);
    if (edit.kind === 'user' || edit.kind === 'segment') {
      if (typeof edit.text !== 'string' || edit.text.length === 0) {
        reject();
      }
    }
    for (const ref of edit.sources) {
      assertTarget(ref, edit, { original, materialized, edited, start, event, history });
    }
    if (edit.kind === 'segment') {
      assertSummary(edit);
    }
    assertClosedCoverage(edit, records);
  }
}

/** 原子追加和物化尾批共用同一守卫，派生只允许对未重绑优化安全降级。 */
export function assertViewCommitBatch(
  sessionId: string,
  before: readonly StoredRecord<SessionEvent>[],
  batch: readonly SessionEvent[],
  historyOf: (
    records: readonly StoredRecord<SessionEvent>[],
    audience?: Readonly<Record<string, string>>,
  ) => ModelHistory,
): void {
  if (!batch.some((event) => event.type === 'session.view-commit')) {
    return;
  }
  const prefix = [...before];
  const fork =
    before.length === 0 &&
    batch[0]?.type === 'session.forked' &&
    batch[0].seedCount === batch.length - 1;
  for (const value of batch) {
    const seq = (prefix.at(-1)?.seq ?? 0) + 1;
    if (value.type === 'session.view-commit') {
      const inherited =
        fork && (value.sourceSessionId !== sessionId || isInheritedView({ seq, value }, prefix));
      if (!inherited) {
        validateViewCommit(value, prefix, sessionId, historyOf(prefix, value.audience));
      }
    }
    prefix.push({ seq, value });
  }
}
